import type { IEventBusMap, Plugin } from 'siyuan'
import type { NightPreferences } from '../nightSettings'
import { NightImages, type NightOptions } from './display'
import type { Records, Storage } from './preferences'

type Host = Pick<typeof import('siyuan'), 'fetchSyncPost' | 'showMessage'>

// Private writes have no abort parameter. Stop waiting on timeout or
// teardown, without assuming how the kernel will finish a late write.
function bounded<T>(operation: (signal: AbortSignal) => Promise<T>, lifetime: AbortSignal) {
  const request = new AbortController()
  const cancel = () => request.abort()
  const timer = setTimeout(cancel, 10_000)
  lifetime.addEventListener('abort', cancel)
  return new Promise<T>((resolve, reject) => {
    request.signal.addEventListener('abort', () => reject(request.signal.reason))
    operation(request.signal).then(resolve, reject)
  }).finally(() => {
    clearTimeout(timer)
    lifetime.removeEventListener('abort', cancel)
  })
}

function privateStorage(plugin: Plugin, { fetchSyncPost, showMessage }: Host, lifetime: AbortSignal): Storage {
  return {
    async list(directory) {
      const path = `/data/storage/petal/${plugin.name}/${directory}`
      const result = await bounded(signal =>
        fetchSyncPost('/api/file/readDir', { path }, undefined, false, signal), lifetime)
      if (result.code === 404 && result.msg === 'path does not exist' && result.data === null) return new Map()
      if (result.code !== 0 || !Array.isArray(result.data)) throw new Error('Cannot list preferences')
      const files: Records = new Map()
      for (const entry of result.data) {
        if (typeof entry?.name !== 'string' || typeof entry.isDir !== 'boolean' ||
            typeof entry.isSymlink !== 'boolean') throw new Error('Invalid directory entry')
        // An occupied path must not be offered for save or removal as
        // though it were a missing record.
        files.set(entry.name, entry.isDir || entry.isSymlink ? 'blocked' : 'regular')
      }
      return files
    },
    async read(file) {
      const path = `/data/storage/petal/${plugin.name}/${file}`
      // getFile can supply JSON-decoded values or the raw body. Never
      // accept a fallback from loadData's potentially stale session cache.
      const value = await bounded(async signal => {
        const data: unknown = await fetchSyncPost('/api/file/getFile', { path }, undefined, false, signal)
        return data instanceof Blob ? data.text() : data
      }, lifetime)
      if (value === 1 || value === '1') return 'dim'
      if (value === 2 || value === '2') return 'invert'
      throw new Error('Unreadable image treatment')
    },
    async write(path, choice) {
      const result = await bounded(() =>
        choice === 'default' ? plugin.removeData(path) : plugin.saveData(path, choice === 'dim' ? '1' : '2'), lifetime)
      if (result?.code !== 0) throw new Error('Unconfirmed preference change')
    },
    report: message => showMessage(message, 5000, 'error'),
  }
}

type MenuEvent = CustomEvent<IEventBusMap['open-menu-image']>

export function connectNightImages(plugin: Plugin, host: Host, options?: () => NightOptions, changed = () => {}) {
  const lifetime = new AbortController()
  const images = new NightImages(privateStorage(plugin, host, lifetime.signal),
    () => !window.siyuan.config?.readonly && !window.siyuan.isPublish, refreshLibrary, options)
  let active: { current: () => boolean; remove: () => void } | undefined

  function refreshLibrary() {
    if (active && !active.current()) active.remove()
    changed()
  }

  function openMenu({ detail: { menu, element } }: MenuEvent) {
    if (lifetime.signal.aborted) return
    active?.remove()
    const action = images.editorAction(element.querySelector('img'))
    if (!action) return
    let button: HTMLElement | undefined
    function remove() {
      button?.remove()
      if (active?.remove === remove) active = undefined
    }
    active = { current: () => button?.isConnected !== false && action.current(), remove }
    menu.addItem({
      label: action.label,
      type: 'submenu',
      bind: element => { button = element },
      submenu: action.choices.map(({ label, checked, apply }) => ({
        label,
        checked,
        click() {
          if (active?.remove !== remove || !active.current()) return
          // Leave the parent attached for SiYuan's native menu dismissal.
          active = undefined
          apply()
        },
      })),
    })
  }

  const trackViewer = (event: Event) => images.trackViewer(event.target)
  const observer = new MutationObserver(changes => {
    if (active && !active.current()) active.remove()
    if (changes.some(change => change.type === 'attributes' ||
        [...change.addedNodes, ...change.removedNodes].some(node =>
          node instanceof Element && (node.matches('img') || node.querySelector('img'))))) {
      images.render()
      if (changes.some(change => change.attributeName === 'data-theme-mode')) refreshLibrary()
    }
  })
  observer.observe(document.documentElement, { attributeFilter: ['data-theme-mode'] })
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['src', 'srcset'] })
  document.addEventListener('click', trackViewer, true)
  document.addEventListener('dblclick', trackViewer, true)
  plugin.eventBus.on('open-menu-image', openMenu)
  function disconnect() {
    plugin.eventBus.off('open-menu-image', openMenu)
    document.removeEventListener('click', trackViewer, true)
    document.removeEventListener('dblclick', trackViewer, true)
    observer.disconnect()
    active?.remove()
    images.close()
    lifetime.abort()
  }
  return Object.assign(disconnect, {
    images,
    refresh() {
      if (lifetime.signal.aborted) return
      images.render()
      refreshLibrary()
    },
  })
}

type Render = (images: NightImages | undefined) => void

// Keep tab subscriptions alive while the feature is disabled. Re-enabling
// starts a fresh storage session and updates already mounted thumbnails.
export function watchNightImages(plugin: Plugin, host: Host, settings: Pick<NightPreferences, 'get' | 'subscribe'>) {
  const views = new Set<Render>()
  let connection: ReturnType<typeof connectNightImages> | undefined
  let options = settings.get()
  function publish() {
    for (const render of views) render(connection?.images)
  }
  function update() {
    const next = settings.get()
    if (next.enabled && connection) {
      if (next !== options) connection.refresh()
    } else if (next.enabled) {
      connection = connectNightImages(plugin, host, settings.get, publish)
      publish()
    } else if (connection) {
      connection()
      connection = undefined
      publish()
    }
    options = next
  }
  update()
  const unsubscribe = settings.subscribe(update)
  return {
    subscribe(render: Render) {
      views.add(render)
      render(connection?.images)
      return () => { views.delete(render) }
    },
    stop() {
      unsubscribe()
      connection?.()
      connection = undefined
      publish()
      views.clear()
    },
  }
}

export type NightLibrary = ReturnType<typeof watchNightImages>['subscribe']
