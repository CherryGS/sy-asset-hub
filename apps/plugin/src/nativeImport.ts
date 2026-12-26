import type { EventBus, IEventBusMap, IProtyle } from 'siyuan'
import { monthlyFolder, importNotice } from './monthlyImport'
import { importScope } from './importScope'
import { destination, directUpload } from './uploadOptions'
import { batchDuration, defaults, planUpload, type AvifOptions } from './avif/selection'
import { selectionNotice } from './avif/results'
import { runWorker } from './avif/worker'

type Detail = IEventBusMap['before-upload-assets']
type ImportOptions = {
  avif?: AvifOptions
  monthly?: boolean
  mobile?: boolean
  arrived?: (paths: string[]) => void
}
type Pending = {
  editor: IProtyle
  options: IProtyle['options']['upload']
  invalidate: () => void
  release: () => void
}

async function checkScope(editor: IProtyle, folder: string | undefined, abort: AbortSignal, unload: AbortSignal) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 1000)
  try {
    const signal = AbortSignal.any([abort, unload, controller.signal])
    const aborted = new Promise<'unknown'>(resolve => {
      signal.addEventListener('abort', () => resolve('unknown'), { once: true })
    })
    return await Promise.race([aborted,
      importScope(editor.notebookId ?? '', editor.block?.rootID ?? '', editor.path, folder, signal)])
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timeout)
    controller.abort()
  }
}

export function listenForImports(bus: EventBus, supported: () => boolean, notify: (text: string) => void,
  preferences: () => ImportOptions) {
  const pending = new Set<Pending>()
  const lifecycle = new AbortController()
  function before({ detail }: CustomEvent<Detail>) {
    const deadline = performance.now() + batchDuration
    const { protyle: editor, signal, input, source, target } = detail
    if (signal.aborted || lifecycle.signal.aborted) return
    const candidate = target === 'editor' && ['paste', 'drop', 'file-picker'].includes(source)
    const { avif: settings = defaults, monthly, mobile = false, arrived } = preferences()
    const folder = candidate && !mobile && monthly ? monthlyFolder(new Date()) : undefined
    if (!editor) {
      if (folder) detail.onComplete(result => {
        const message = importNotice(result)
        if (message && !signal.aborted && !lifecycle.signal.aborted) notify(message)
      })
      return
    }
    const options = editor.options?.upload
    let isolated = true
    let directed = false
    let restore: (() => void) | undefined
    function invalidate() {
      isolated = false
      restore?.()
    }
    function release() {
      invalidate()
      pending.delete(request)
      signal.removeEventListener('abort', release)
    }
    const request = { editor, options, invalidate, release }
    // Later subscribers can substitute the same File objects even for non-candidates.
    function checkOverlap() {
      for (const other of pending) {
        if (other === request) continue
        if (other.editor === editor || (options && (other.options === options || other.editor.options?.upload === options))) {
          other.invalidate()
          invalidate()
        }
      }
    }
    checkOverlap()
    pending.add(request)
    signal.addEventListener('abort', release, { once: true })
    let placement: ReturnType<typeof destination>
    let eligible = false
    let batch: ReturnType<typeof planUpload>
    try {
      if (candidate) placement = destination(options)
      eligible = placement === 'default' && input.kind === 'files' && supported() &&
        (!detail.allowedInputKinds || detail.allowedInputKinds.includes('files')) &&
        (detail.requiredFileCount === undefined || detail.requiredFileCount === input.files.length)
      if (eligible) batch = planUpload(detail, options?.accept, settings, mobile)
    } catch {
      // Unexpected host options must not fail the synchronous event dispatch.
    }
    if (!folder && !batch && (mobile || !arrived)) {
      detail.onComplete(release)
      return
    }
    const scope = candidate && placement !== 'outside'
      ? checkScope(editor, eligible && isolated ? folder : undefined, signal, lifecycle.signal) : undefined
    detail.onComplete(result => {
      release()
      if (!scope || mobile) return
      void scope.then(destination => {
        if (lifecycle.signal.aborted || signal.aborted || destination === 'private') return
        const confirmed = directed && typeof destination === 'object' ? destination : undefined
        const message = folder && importNotice(result, confirmed?.folder, confirmed?.existing)
        if (message) notify(message)
        if (destination !== 'unknown' && (result.status === 'success' || result.status === 'partial')) {
          const failed = new Set(result.failedFiles?.map(file => file.index))
          const paths = new Set(result.succFiles?.filter(file => !failed.has(file.index)).map(file => file.path))
          if (paths.size) arrived?.([...paths])
        }
      })
    })
    // An open tab observes native uploads without taking over the editor request.
    if ((!folder && !batch) || !scope || !eligible || input.kind !== 'files' || !isolated || !options) return
    const originals = input
    const accept = options.accept
    const root = editor.block?.rootID
    const notebook = editor.notebookId
    const path = editor.path
    function current() {
      // Another pending editor can switch to these options after either event.
      checkOverlap()
      return isolated && !lifecycle.signal.aborted && !signal.aborted && editor?.options?.upload === options &&
        !!editor?.upload && editor.block?.rootID === root && editor.notebookId === notebook && editor.path === path
    }

    async function select() {
      if (!batch || destination(options) !== 'default') return originals
      const { files, jobs, outcomes } = batch
      const combined = AbortSignal.any([signal, lifecycle.signal])
      const results = jobs.length ? await runWorker(jobs, combined, deadline) : []
      if (!current() || destination(options) !== 'default' || options?.accept !== accept) return originals
      jobs.forEach(({ index }, i) => {
        const result = results[i]
        outcomes[index] = result
        if (result instanceof File) files[index] = result
      })
      const notice = selectionNotice(originals.files, outcomes, settings)
      if (notice) notify(notice.text)
      return { kind: 'files' as const, files }
    }

    detail.respondWith(scope.then(async scopeResult => {
      if ((typeof scopeResult !== 'object' && scopeResult !== 'global') || !current()) return originals
      // Conversion failures must leave the normal monthly path available.
      const selected = batch ? await select().catch(() => originals) : originals
      if (!current()) return originals
      if (folder) restore = directUpload(options, selected.files, folder, current, () => {
        // Form construction is our only submission signal. Transfers can finish in any order.
        directed = true
        release()
      })
      return selected
    }).catch(() => {
      invalidate()
      return originals
    }).then(selected => signal.aborted ? { action: 'cancel' as const }
      : { action: 'replace' as const, input: isolated ? selected : originals }))
  }

  bus.on('before-upload-assets', before)
  return () => {
    lifecycle.abort()
    bus.off('before-upload-assets', before)
    for (const request of pending) request.release()
  }
}
