import type { EventBus, IEventBusMap } from 'siyuan'
import type { FileInfo } from './assets'
import { managedFiles, reference } from './managedFile'
import { editorScope } from './importScope'
import { checking } from './observations'
import type { UsageService } from './usage'
import { t } from './hostMessages'

type Action = 'locate' | 'properties' | 'check'
export type Reveal = { action: Action; file: FileInfo; signal: AbortSignal }
type Menu = IEventBusMap['open-menu-image']

export function checkRequested(request: Reveal, usage: UsageService, inventory: Iterable<string>, partial: boolean,
  notify: (text: string) => void) {
  if (request.action !== 'check' || request.signal.aborted) return
  if (usage.getSnapshot().converting) notify(t('converting'))
  else if (checking(usage.getSnapshot())) notify(usage.getSnapshot().scope === 'duplicates'
    ? t('checkingDuplicates') : t('checkingReferences'))
  else void usage.start('current', [request.file.path], partial, [...inventory])
}

export function editorMenus(bus: EventBus, open: (request: Reveal) => Promise<boolean>,
  notify: (text: string) => void, icon: string) {
  let active: AbortController | undefined
  let disposed = false
  function offer({ menu, protyle }: Menu, raw: string | null) {
    const target = reference(raw)
    const notebook = protyle?.notebookId
    const root = protyle?.block?.rootID
    const path = protyle?.path
    if (!target || !notebook || !root) return
    const invoke = async (action: Action) => {
      if (disposed) return
      active?.abort()
      active = new AbortController()
      const { signal } = active
      try {
        if (!target.box && await editorScope(notebook, root, path, signal, target) !== 'global') throw new Error()
        const [file] = await managedFiles([target], signal, target.box ? notebook : undefined)
        if (file && !signal.aborted && await open({ action, file, signal })) return
      } catch { /* Fail closed on unavailable notebook or directory evidence. */ }
      if (!signal.aborted) notify(t('cannotLocate'))
    }
    menu.addItem({ label: t('name'), icon, submenu: [
      { label: t('locate'), click: () => invoke('locate') },
      { label: t('properties'), click: () => invoke('properties') },
      { label: t('checkFile'), click: () => invoke('check') },
    ] })
  }
  function image({ detail }: CustomEvent<Menu>) {
    offer(detail, detail.element.querySelector('img')?.getAttribute('data-src') ?? null)
  }
  function link({ detail }: CustomEvent<Menu>) {
    offer(detail, detail.element.getAttribute('data-href'))
  }
  bus.on('open-menu-image', image)
  bus.on('open-menu-link', link)
  return () => {
    disposed = true
    active?.abort()
    bus.off('open-menu-image', image)
    bus.off('open-menu-link', link)
  }
}

type Receive = (files: FileInfo[], reveal?: Reveal) => void

// The host returns the panel before React necessarily commits its first render.
export function tabInbox() {
  let receive: Receive | undefined
  const pending = new Map<string, FileInfo>()
  let latest: Reveal | undefined
  return {
    send(files: FileInfo[], reveal?: Reveal) {
      if (receive) return receive(files, reveal)
      for (const file of files) pending.set(file.path, file)
      if (reveal) latest = reveal
    },
    connect(listener: Receive) {
      receive = listener
      if (pending.size) listener([...pending.values()], latest)
      pending.clear()
      latest = undefined
      return () => { receive = undefined }
    },
  }
}
export type Inbox = ReturnType<typeof tabInbox>
