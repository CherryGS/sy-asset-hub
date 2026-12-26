import type { EventBus, IEventBusMap, IProtyle } from 'siyuan'
import { monthlyFolder, importNotice } from './monthlyImport'
import { importScope } from './importScope'
import { destination, directUpload } from './uploadOptions'

type Detail = IEventBusMap['before-upload-assets']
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
  arrived?: (paths: string[]) => void) {
  const pending = new Set<Pending>()
  const lifecycle = new AbortController()
  function before({ detail }: CustomEvent<Detail>) {
    const { protyle: editor, signal, input, source, target } = detail
    if (signal.aborted || lifecycle.signal.aborted) return
    const candidate = target === 'editor' && ['paste', 'drop', 'file-picker'].includes(source)
    if (!editor) {
      if (candidate) detail.onComplete(result => {
        const message = importNotice(result)
        if (message && !signal.aborted && !lifecycle.signal.aborted) notify(message)
      })
      return
    }
    const folder = monthlyFolder(new Date())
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
    try {
      if (candidate) placement = destination(options)
      eligible = placement === 'default' && input.kind === 'files' && supported()
    } catch {
      // Unexpected host options must not fail the synchronous event dispatch.
    }
    const scope = candidate && placement !== 'outside'
      ? checkScope(editor, eligible && isolated ? folder : undefined, signal, lifecycle.signal) : undefined
    detail.onComplete(result => {
      release()
      if (!scope) return
      void scope.then(destination => {
        if (lifecycle.signal.aborted || signal.aborted || destination === 'private') return
        const confirmed = directed && typeof destination === 'object' ? destination : undefined
        const message = importNotice(result, confirmed?.folder, confirmed?.existing)
        if (message) notify(message)
        if (destination !== 'unknown' && (result.status === 'success' || result.status === 'partial')) {
          const failed = new Set(result.failedFiles?.map(file => file.index))
          const paths = new Set(result.succFiles?.filter(file => !failed.has(file.index)).map(file => file.path))
          if (paths.size) arrived?.([...paths])
        }
      })
    })
    if (!scope || !eligible || input.kind !== 'files' || !isolated || !options) return
    const root = editor.block?.rootID
    const notebook = editor.notebookId
    const path = editor.path
    function current() {
      // Another pending editor can switch to these options after either event.
      checkOverlap()
      return isolated && !signal.aborted && editor?.options?.upload === options &&
        !!editor?.upload && editor.block?.rootID === root && editor.notebookId === notebook && editor.path === path
    }

    detail.respondWith(scope.then(destination => {
      if (typeof destination === 'object' && current()) {
        restore = directUpload(options, input.files, folder, current, () => {
          // Form construction is our only submission signal. Transfers can finish in any order.
          directed = true
          release()
        })
      }
    }).catch(() => invalidate()).then(() => ({ action: 'replace' as const, input })))
  }

  bus.on('before-upload-assets', before)
  return () => {
    lifecycle.abort()
    bus.off('before-upload-assets', before)
    for (const request of pending) request.release()
  }
}
