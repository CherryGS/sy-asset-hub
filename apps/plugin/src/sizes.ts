import type { Asset, FileInfo } from './assets'
import { metadata } from './workspace'

// One queue per inventory. The index and database clues can arrive independently
// without invalidating measured files or restarting a scan.
export function sizeQueue(read = metadata) {
  const inventory = new Map<string, FileInfo>()
  const request = new AbortController()
  const { signal } = request
  const started = new Set<string>()
  const measured = new Map<string, FileInfo>()
  const listeners = new Set<() => void>()
  const actions = new Map<string, Set<(info: FileInfo) => void>>()
  const remaining: string[] = []
  let cursor = 0
  let nearby: Iterator<string> = [].values()
  let selection: ReadonlySet<string> = new Set()
  let selected = selection.values()
  let scan = false
  let running = 0
  let published = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function publish() {
    timer = undefined
    published = measured.size
    for (const listener of listeners) listener()
  }

  function next(paths: Iterator<string>) {
    for (let item = paths.next(); !item.done; item = paths.next()) {
      if (!started.has(item.value) && inventory.has(item.value)) return item.value
    }
  }

  function pump() {
    while (running < 4 && !signal.aborted) {
      let path = next(actions.keys()) ?? next(nearby) ?? next(selected)
      while (!path && scan && cursor < remaining.length) {
        const candidate = remaining[cursor++]
        if (!started.has(candidate)) path = candidate
      }
      if (!path) break
      started.add(path)
      running++
      const file = inventory.get(path)!
      void read(file, signal).catch(() => file).then(info => {
        if (signal.aborted) return
        running--
        // A settled entry with no size is unavailable. An absent entry is pending.
        measured.set(path, info)
        actions.get(path)?.forEach(resolve => resolve(info))
        actions.delete(path)
        timer ??= setTimeout(publish, 80)
        pump()
      })
    }
  }
  return {
    append(files: FileInfo[]) {
      for (const file of files) {
        if (inventory.has(file.path)) continue
        inventory.set(file.path, file)
        remaining.push(file.path)
      }
      // A refreshed selection can refer to paths discovered only in later batches.
      selected = selection.values()
      pump()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    progress: () => published,
    get: (path: string) => measured.get(path),
    merge(file: Asset) {
      const info = measured.get(file.path)
      return info ? { ...file, ...info } : file
    },
    window(paths: string[]) {
      nearby = paths.values()
      pump()
    },
    demand(paths: ReadonlySet<string>, all: boolean) {
      selection = paths
      selected = selection.values()
      scan = all
      pump()
    },
    // Explicit open and properties share in-flight reads with the viewport.
    async resolve(file: Asset) {
      if (signal.aborted || !inventory.has(file.path)) return file
      const info = measured.get(file.path) ?? await new Promise<FileInfo>(resolve => {
        const waiting = actions.get(file.path) ?? new Set()
        waiting.add(resolve)
        actions.set(file.path, waiting)
        pump()
      })
      return { ...file, ...info }
    },
    dispose() {
      request.abort()
      clearTimeout(timer)
      for (const [path, waiting] of actions) waiting.forEach(resolve => resolve(inventory.get(path)!))
      actions.clear()
    },
  }
}

export type SizeQueue = ReturnType<typeof sizeQueue>
