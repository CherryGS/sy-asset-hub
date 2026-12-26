import { inventory } from './workspace'
import { interpretBatch, requestPath } from './usageEvidence'
import { restoreObservations } from './usageCache'

export type UsageScope = 'current' | 'selected' | 'all'
export type Notebook = { id: string; name: string; closed: boolean; encrypted: boolean }
type Owner = { notebook: string; rootID: string }
export type NoteUsage = Owner & { blockID: string; type: string }
export type ValueUsage = { avID: string; valueID: string; owners: Owner[] }

export type Observation = {
  path: string
  time: number
  historical: boolean
  complete: boolean
  issues: string[]
  excluded: string[]
  notes: NoteUsage[]
  values: ValueUsage[]
}

export type UsageSnapshot = {
  status: 'idle' | 'running' | 'canceling' | 'canceled' | 'done'
  progress?: { phase: 'inventory' | 'notebooks' | 'lookup'; started: number; count: number }
  scope?: UsageScope
  paths: readonly string[]
  time?: number
  issues: string[]
  memoryOnly: boolean
  latest: ReadonlyMap<string, Observation>
  previous: ReadonlyMap<string, Observation>
  notebooks: ReadonlyMap<string, Notebook>
}

async function post(route: string, signal: AbortSignal, body: object = {}) {
  signal.throwIfAborted()
  const response = await fetch(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  })
  if (!response.ok) throw new Error(response.statusText)
  return response.json()
}

export async function readNotebooks(signal: AbortSignal) {
  const result = await post('/api/notebook/lsNotebooks', signal)
  if (result.code !== 0 || !Array.isArray(result.data?.notebooks)) throw new Error()
  const books = new Map<string, Notebook>()
  for (const book of result.data.notebooks) {
    const { id, name, closed, encrypted } = book
    if (!id || typeof id !== 'string' || typeof name !== 'string' || books.has(id)
      || typeof closed !== 'boolean' || typeof encrypted !== 'boolean') throw new Error()
    books.set(id, { id, name, closed, encrypted })
  }
  return books
}

export class UsageService {
  private snapshot: UsageSnapshot = {
    status: 'idle', paths: [], issues: [], memoryOnly: false,
    latest: new Map(), previous: new Map(), notebooks: new Map(),
  }
  private listeners = new Set<() => void>()
  private lifetime = new AbortController()
  private active?: AbortController
  private key?: string
  private saved = new Map<string, Observation>()

  constructor() {
    void this.restore()
  }

  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private update(changes: Partial<UsageSnapshot>) {
    this.snapshot = { ...this.snapshot, ...changes }
    this.listeners.forEach(listener => listener())
  }

  private async restore() {
    const { signal } = this.lifetime
    try {
      const result = await post('/api/system/getWorkspaceInfo', signal)
      if (signal.aborted) return
      const dir = result.data?.workspaceDir
      if (result.code !== 0 || typeof dir !== 'string' || !dir.trim()) throw new Error()
      this.key = 'sy-asset-hub:usage:v1:' + dir
      const restored = restoreObservations(localStorage.getItem(this.key))
      // A check may have finished while the workspace identity was loading.
      const previous = new Map(this.snapshot.previous)
      for (const [path, old] of restored) {
        if (this.snapshot.latest.has(path) && !previous.has(path)) previous.set(path, old)
      }
      const pending = this.saved.size > 0
      this.saved = new Map([...restored, ...this.saved])
      if (pending) this.persist()
      if (!restored.size) return
      this.update({ latest: new Map([...restored, ...this.snapshot.latest]), previous })
    } catch {
      if (!signal.aborted) this.update({ memoryOnly: true })
    }
  }

  async refreshNotebooks(signal: AbortSignal) {
    const before = this.snapshot.notebooks
    const notebooks = await readNotebooks(signal).catch(() => undefined)
    if (notebooks && !signal.aborted && !this.lifetime.signal.aborted && before === this.snapshot.notebooks) {
      this.update({ notebooks })
    }
  }

  private persist() {
    if (!this.key || this.snapshot.memoryOnly) return
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.saved.values()]))
    } catch {
      this.update({ memoryOnly: true })
    }
  }

  async start(scope: UsageScope, paths: readonly string[], partial = false, inventoryPaths: readonly string[] = paths) {
    if (this.active || this.lifetime.signal.aborted) return
    let targets = [...new Set(paths)]
    const knownPaths = scope === 'all' ? undefined : new Set(inventoryPaths)
    if (scope !== 'all' && !targets.length) return
    const controller = new AbortController()
    const { signal } = controller
    this.active = controller
    const started = Date.now()
    this.update({ status: 'running', scope, paths: targets, issues: [], time: undefined,
      progress: scope === 'all' ? { phase: 'inventory', started, count: 0 }
        : { phase: 'notebooks', started, count: targets.length } })
    const issues: string[] = []
    let batch: unknown
    let books: Map<string, Notebook> | undefined
    try {
      if (scope === 'all') {
        try {
          const fresh = await inventory(signal, files => {
            if (!signal.aborted) this.update({ progress: { phase: 'inventory', started, count: files.length } })
          })
          signal.throwIfAborted()
          targets = [...new Set(fresh.files.map(file => file.path))]
          partial = fresh.partial
        } catch {
          partial = true
        }
        signal.throwIfAborted()
        if (partial) issues.push('资源列表不完整，仅查询已列出的文件')
        if (!targets.length) issues.push('未找到可查询的资源文件')
        this.update({ paths: targets, issues: [...issues], progress: { phase: 'notebooks', started, count: targets.length } })
      }
      const encoded = targets.map(requestPath).filter(path => !!path)
      if (encoded.length) {
        books = await readNotebooks(signal).catch(() => undefined)
        signal.throwIfAborted()
        this.update({ progress: { phase: 'lookup', started, count: encoded.length } })
        batch = await post('/api/asset/findAssetReferences', signal, { paths: encoded })
      }
    } catch {
      // A rejected request and an interrupted read both lack a completed batch.
    }
    if (this.active !== controller) return
    const time = Date.now()
    const latest = new Map<string, Observation>()
    for (const [path, old] of this.snapshot.latest) {
      latest.set(path, old.historical ? old : { ...old, historical: true })
    }
    const previous = new Map(this.snapshot.previous)
    const problems = new Set(issues)
    if (signal.aborted) problems.add('查询已取消')
    let changed = false
    const allPaths = knownPaths ?? new Set(targets)
    for (const result of interpretBatch(targets, signal.aborted ? undefined : batch, books, time, signal.aborted, allPaths)) {
      result.issues.forEach(issue => problems.add(issue))
      const old = this.saved.get(result.path)
      if (old) previous.set(result.path, { ...old, historical: true })
      latest.set(result.path, result)
      if (result.complete || result.notes.length || result.values.length) {
        this.saved.set(result.path, result)
        changed = true
      }
    }
    if (changed) this.persist()
    this.active = undefined
    this.update({
      status: signal.aborted ? 'canceled' : 'done', issues: [...problems], latest, previous,
      time, progress: undefined, notebooks: books ?? this.snapshot.notebooks,
    })
  }

  cancel = () => {
    if (!this.active || this.active.signal.aborted) return
    this.active.abort()
    this.update({ status: 'canceling' })
  }

  dispose() {
    this.lifetime.abort()
    this.active?.abort()
    this.active = undefined
    this.listeners.clear()
  }
}
