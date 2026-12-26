import { t } from './usageMessages'
import { bounded, discovery, negativeStat } from './discovery'
import type { BlockLocation, FileInfo, FileStatus } from './assets'
import { inventory, readOrder, readNotebooks } from './workspace'
import { interpretBatch, requestPath } from './usageEvidence'
import { restoreObservations } from './usageCache'
import { checkDuplicates } from './duplicateCheck'
import type { DuplicateReport } from './duplicates'
import { history, readReport, prepareRebuild, openBatch, canOpenBatch, type History } from './migrationHistory'
import type { Batch } from './migrationEvidence'
import type { MigrationScope } from './migrationRules'
import { executeMigration, previewMigration, type Review, type Report } from './migration'

export type UsageScope = 'current' | 'selected' | 'all' | 'quick' | 'full' | 'combined' | 'duplicates'
export type Finding = { status: FileStatus; time: number }
export type Availability = ReadonlyMap<string, Finding | 'retired'>
type DiscoveryReport = { candidates: number; missing: number; unresolved: string[]; excluded: string[] }
export type Notebook = { id: string; name: string; closed: boolean; encrypted: boolean }
type Owner = { notebook: string; rootID: string }
export type NoteUsage = Owner & { blockID: string; type: string }
export type ValueUsage = { avID: string; valueID: string; owners: Owner[] }

export type Observation = {
  finding?: Finding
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
  converting?: boolean
  migration?: Migration
  revision?: number
  status: 'idle' | 'running' | 'canceling' | 'canceled' | 'done'
  availability?: Availability
  discoveredDocs?: ReadonlyMap<string, BlockLocation>
  databaseNames?: ReadonlyMap<string, string>
  discovery?: DiscoveryReport
  duplicates?: DuplicateReport
  progress?: { phase: 'discovery' | 'verification' | 'inventory' | 'notebooks' | 'lookup' | 'sizes' | 'compare'; started: number; count: number }
  scope?: UsageScope
  paths: readonly string[]
  time?: number
  issues: string[]
  memoryOnly: boolean
  latest: ReadonlyMap<string, Observation>
  previous: ReadonlyMap<string, Observation>
  notebooks: ReadonlyMap<string, Notebook>
}

type ReportActions = {
  desktop?: boolean
  busy?: string
  publishing?: boolean
  warning?: string
  viewer?: { batch: Batch; text: string }
  confirm?: { batch: Batch; publish: Awaited<ReturnType<typeof prepareRebuild>>['publish'] }
}
export type Records = ReportActions & (
  | { phase: 'report'; review: Review; report: Report }
  | { phase: 'history'; history: History }
)

export type Migration =
  | Records
  | { phase: 'preview'; message: string; started: number }
  | { phase: 'error'; message: string }
  | { phase: 'review'; review: Review }
  | { phase: 'running'; review: Review; message: string; started: number; stopping: boolean }

async function post(route: string, signal: AbortSignal, body: object = {}) {
  signal.throwIfAborted()
  const response = await fetch(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  })
  if (!response.ok) throw new Error(response.statusText)
  return response.json()
}

export { readNotebooks }

export class UsageService {
  private snapshot: UsageSnapshot = {
    status: 'idle', paths: [], issues: [], memoryOnly: false,
    latest: new Map(), previous: new Map(), notebooks: new Map(),
  }
  private listeners = new Set<() => void>()
  private lifetime = new AbortController()
  private active?: AbortController
  private migrating?: AbortController
  private restored: Promise<void>
  private key?: string
  private seen = new Map<string, number>()
  private checked = new Map<string, number>()
  private arrivals = new Set<(files: FileInfo[]) => void>()
  private saved = new Map<string, Observation>()

  constructor() {
    this.restored = this.restore()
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

  onRecovery(receive: (files: FileInfo[]) => void) {
    this.arrivals.add(receive)
    return () => { this.arrivals.delete(receive) }
  }

  noteFiles(files: FileInfo[], publish = false) {
    const availability = new Map(this.snapshot.availability)
    const recovered: FileInfo[] = []
    for (const file of files) {
      const order = readOrder(file)
      if (order < (this.seen.get(file.path) ?? 0)) continue
      this.seen.set(file.path, order)
      if (order < (this.checked.get(file.path) ?? 0)) continue
      if (availability.delete(file.path) || publish) recovered.push(file)
    }
    if (recovered.length) this.arrivals.forEach(receive => receive(recovered))
    if (availability.size !== (this.snapshot.availability?.size ?? 0)) {
      this.update({ availability })
      this.persist()
    }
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
      const availability = new Map(this.snapshot.availability)
      let reconciled = false
      for (const [path, old] of restored) {
        if (!old.finding || availability.has(path)) continue
        const newer = this.saved.get(path)
        if (this.seen.has(path) || (newer?.complete && !newer.notes.length && !newer.values.length)) reconciled = true
        else availability.set(path, old.finding)
      }
      // A check may have finished while the workspace identity was loading.
      const previous = new Map(this.snapshot.previous)
      for (const [path, old] of restored) {
        if (this.snapshot.latest.has(path) && !previous.has(path)) previous.set(path, old)
      }
      const pending = this.saved.size > 0
      this.saved = new Map([...restored, ...this.saved])
      if (restored.size) this.update({ latest: new Map([...restored, ...this.snapshot.latest]), previous, availability })
      if (pending || reconciled) this.persist()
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
      localStorage.setItem(this.key, JSON.stringify([...this.saved.values()].map(row => {
        const finding = this.snapshot.availability?.get(row.path)
        return { ...row, finding: finding === 'retired' ? undefined : finding }
      })))
    } catch {
      this.update({ memoryOnly: true })
    }
  }

  async start(scope: UsageScope, paths: readonly string[], partial = false, inventoryPaths: readonly string[] = paths) {
    if (this.active || this.snapshot.migration || this.snapshot.converting || this.lifetime.signal.aborted) return
    const discovering = scope === 'quick' || scope === 'full' || scope === 'combined'
    const workspace = scope === 'all' || discovering || scope === 'duplicates'
    let targets = workspace ? [] : [...new Set(paths)]
    if (!workspace && !targets.length) return
    const controller = new AbortController()
    const { signal } = controller
    this.active = controller
    const started = Date.now()
    const report: DiscoveryReport | undefined = discovering
      ? { candidates: 0, missing: 0, unresolved: [], excluded: [] } : undefined
    this.update({ status: 'running', scope, paths: targets, issues: [], time: undefined, discovery: undefined,
      progress: { phase: workspace ? 'inventory' : 'notebooks', started, count: targets.length } })
    if (scope === 'duplicates') {
      const { report, files } = await checkDuplicates(signal, (phase, count) => {
        if (!signal.aborted) this.update({ progress: { phase, started, count } })
      })
      if (this.active !== controller) return
      this.noteFiles(files, true)
      this.active = undefined
      this.update({ duplicates: report, status: report.canceled ? 'canceled' : 'done', time: report.time, progress: undefined })
      return
    }
    const issues: string[] = []
    const directories = new Map<string, number>()
    const scan = discovery(signal, issues)
    const present = new Set<string>()
    const ambiguous = new Set<string>()
    let batch: unknown
    let books: Map<string, Notebook> | undefined
    try {
      if (workspace) {
        try {
          const fresh = await inventory(signal, files => {
            if (!signal.aborted) this.update({ progress: { phase: 'inventory', started, count: files.length } })
          }, undefined, discovering ? directories : undefined)
          signal.throwIfAborted()
          this.noteFiles(fresh.files)
          for (const file of fresh.files) present.add(file.path)
          partial = fresh.partial
        } catch {
          partial = true
        }
        signal.throwIfAborted()
        if (partial) issues.push(t('partial'))
        if (scope === 'all' || scope === 'combined') targets = [...present]
        this.update({ paths: targets, issues: [...issues], progress: { phase: 'notebooks', started, count: targets.length } })
      }
      books = await readNotebooks(signal).catch(() => undefined)
      signal.throwIfAborted()
      if (workspace) {
        const union = new Set(targets)
        if (report) {
          report.excluded = [...books?.values() ?? []].filter(book => book.encrypted).map(book => book.name || book.id)
          this.update({ progress: { phase: 'discovery', started, count: 0 } })
          const candidates = await scan.collect(books, scope !== 'quick')
          for (const path of candidates) if (!present.has(path)) union.add(path)
        }
        if (scope !== 'quick') {
          for (const [path, entry] of this.snapshot.availability ?? []) if (entry !== 'retired') union.add(path)
        }
        if (report) {
          await bounded(union, signal, async path => {
            if (present.has(path)) return
            try {
              // A listed notebook-local file is outside the managed tree.
              if (await scan.local(path)) union.delete(path)
              else {
                const encoded = requestPath(path)
                if (!encoded || (encoded !== path && (present.has(encoded) || await scan.local(encoded)))) ambiguous.add(path)
              }
            } catch {
              ambiguous.add(path)
            }
          })
          report.candidates = [...union].filter(path => !present.has(path)).length
        }
        targets = [...union]
        if (!targets.length && !report) issues.push(t('noAssets'))
      }
      const encoded = targets.map(requestPath).filter(path => !!path)
      this.update({ paths: targets, progress: { phase: 'lookup', started, count: encoded.length } })
      if (encoded.length) batch = await post('/api/asset/findAssetReferences', signal, { paths: encoded })
      signal.throwIfAborted()
    } catch {
      batch = undefined
    }
    if (this.active !== controller) return
    const time = Date.now()
    const known = workspace ? new Set([...present, ...targets]) : new Set(inventoryPaths)
    const results = interpretBatch(targets, batch, books, time, signal.aborted, known)
    const verified = new Map<string, { order: number; finding: Finding }>()
    if (report && !signal.aborted) {
      const absent = results.filter(result => !present.has(result.path))
      this.update({ progress: { phase: 'verification', started, count: absent.length } })
      for (const result of absent) {
        if (ambiguous.has(result.path) && (result.notes.length || result.values.length)) {
          result.complete = false
          result.notes = []
          result.values = []
          result.issues.push(t('conflicts'))
        }
      }
      await bounded(absent, signal, async result => {
        const { path } = result
        if (!result.notes.length && !result.values.length) {
          if (!result.complete) report.unresolved.push(path)
          return
        }
        if (partial) {
          report.unresolved.push(path)
          return
        }
        // Use the read of the nearest listed ancestor, even if later
        // directories in the same inventory finished after an import.
        let folder = path.slice(0, path.lastIndexOf('/'))
        while (folder.includes('/') && !directories.has(folder)) folder = folder.slice(0, folder.lastIndexOf('/'))
        const order = directories.get(folder)
        const negative = await negativeStat(path, signal).catch(() => false)
        if (signal.aborted || !order) return
        if (!negative) report.unresolved.push(path)
        verified.set(path, { order, finding: { status: negative ? '缺失' : '未确定', time } })
      }).catch(() => { issues.push(t('unverifiedPaths')) })
    }
    if (this.active !== controller) return
    const availability = new Map(this.snapshot.availability)
    const latest = new Map<string, Observation>()
    for (const [path, old] of this.snapshot.latest) {
      latest.set(path, old.historical ? old : { ...old, historical: true })
    }
    const previous = new Map(this.snapshot.previous)
    const problems = new Set(issues)
    if (signal.aborted) problems.add(t('checkCanceled'))
    let changed = false
    for (const result of results) {
      const { path } = result
      result.issues.forEach(issue => problems.add(issue))
      const old = this.saved.get(path)
      if (old) previous.set(path, { ...old, historical: true })
      latest.set(path, result)
      if (result.complete || result.notes.length || result.values.length) {
        this.saved.set(path, result)
        changed = true
      }
      if (result.complete && !result.notes.length && !result.values.length && availability.has(path)) {
        availability.set(path, 'retired')
      }
      const proof = verified.get(path)
      if (!proof || proof.order < (this.seen.get(path) ?? 0)) continue
      if (proof.finding.status === '缺失') report!.missing++
      else if (availability.has(path) || this.seen.has(path)) continue
      this.checked.set(path, proof.order)
      availability.set(path, proof.finding)
    }
    // Keep display labels only for confirmed sources. Closed notebooks are
    // absent from the live index and standalone databases have no carrier.
    const discoveredDocs = new Map(this.snapshot.discoveredDocs)
    const databaseNames = new Map(this.snapshot.databaseNames)
    for (const result of results) {
      for (const { rootID, notebook } of result.notes) {
        const doc = scan.documents.get(rootID)
        if (doc?.box === notebook) discoveredDocs.set(rootID, doc)
      }
      for (const { avID, owners } of result.values) {
        const name = scan.databaseNames.get(avID)
        if (name) databaseNames.set(avID, name)
        for (const { rootID, notebook } of owners) {
          const doc = scan.documents.get(rootID)
          if (doc?.box === notebook) discoveredDocs.set(rootID, doc)
        }
      }
    }
    this.active = undefined
    this.update({
      status: signal.aborted ? 'canceled' : 'done', issues: [...problems], latest, previous, availability, discovery: report,
      discoveredDocs, databaseNames,
      time, progress: undefined, notebooks: books ?? this.snapshot.notebooks,
    })
    if (changed) this.persist()
  }

  async previewMigration(scope: MigrationScope = 'root') {
    if (this.active || this.snapshot.migration || this.snapshot.converting || this.lifetime.signal.aborted) return
    const task = this.migrating = new AbortController()
    const started = Date.now()
    const progress = (message: string) => {
      if (!task.signal.aborted) this.update({ migration: { phase: 'preview', message, started } })
    }
    progress(typeof scope === 'object' ? t('checkingFile') : scope === 'root' ? t('readingRoot') : t('readingFolders'))
    try {
      await this.restored
      task.signal.throwIfAborted()
      const review = await previewMigration(task.signal, scope, progress)
      if (!task.signal.aborted) this.update({ migration: { phase: 'review', review } })
    } catch (error) {
      if (!task.signal.aborted) this.update({ migration: {
        phase: 'error', message: error instanceof Error && error.message || t('scopeFailed'),
      } })
    }
  }

  async migrate(review: Review, selected: ReadonlySet<string>, cleanup = false) {
    const current = this.snapshot.migration
    if (current?.phase !== 'review' || current.review !== review || !this.migrating || this.lifetime.signal.aborted) return
    const { signal } = this.migrating
    const started = Date.now()
    const progress = (message: string) => {
      if (!signal.aborted) this.update({ migration: { phase: 'running', message, started, review, stopping: false } })
    }
    progress(t('preparing'))
    const report = await executeMigration(review, selected, signal, progress, this.lifetime.signal, cleanup)
    if (this.lifetime.signal.aborted) return
    if (report.touched.size) this.invalidate(report.touched)
    const batch = { workspace: review.workspace, id: review.backup.split('/').at(-1)! }
    const desktop = report.publication?.available && await canOpenBatch(batch, this.lifetime.signal).catch(() => false)
    if (!this.lifetime.signal.aborted) this.update({ migration: { phase: 'report', review, report, desktop } })
  }

  async migrationHistory() {
    if (this.active || this.snapshot.migration || this.snapshot.converting || this.lifetime.signal.aborted) return
    const task = this.migrating = new AbortController()
    this.update({ migration: { phase: 'history', history: { entries: [], skipped: 0 }, busy: t('readingHistory') } })
    try {
      const records = await history(task.signal)
      const first = records.entries[0]
      const desktop = first && await canOpenBatch(first, task.signal).catch(() => false)
      if (!task.signal.aborted) this.update({ migration: { phase: 'history', history: records, desktop } })
    } catch {
      if (!task.signal.aborted) this.update({ migration: { phase: 'error', message: t('historyFailed') } })
    }
  }

  async reportAction(state: Records, batch: Batch, action: 'read' | 'folder' | 'rebuild' | 'confirm' | 'back') {
    if (this.snapshot.migration !== state || state.busy || this.lifetime.signal.aborted) return
    const next: Records = { ...state, warning: undefined, viewer: undefined, confirm: undefined }
    if (action === 'back') return this.update({ migration: next })
    const rebuilding = action === 'rebuild' || action === 'confirm'
    if (rebuilding && (state.phase !== 'history' || !state.history.entries.some(row => row === batch && !row.available))) return
    const busy = rebuilding ? t('readingRecord') : action === 'read' ? t('readingReport') : t('openingFolder')
    const task = this.migrating = new AbortController()
    const { signal } = task
    this.update({ migration: { ...next, busy } })
    try {
      if (action === 'read') next.viewer = { batch, text: await readReport(batch, signal) }
      else if (action === 'folder') await openBatch(batch, signal)
      else if (next.phase === 'history') {
        const draft = action === 'confirm' && state.confirm?.batch === batch
          ? { complete: true, publish: state.confirm.publish } : await prepareRebuild(batch, signal)
        signal.throwIfAborted()
        if (!draft.complete) next.confirm = { batch, publish: draft.publish }
        else {
          this.update({ migration: { ...next, busy: t('savingReport'), publishing: true } })
          const result = await draft.publish(signal)
          next.warning = result.warning
          if (result.available) next.history = { ...next.history,
            entries: next.history.entries.map(entry => entry === batch ? { ...entry, available: true } : entry) }
        }
      }
      if (!signal.aborted) this.update({ migration: next })
    } catch {
      if (!signal.aborted) this.update({ migration: { ...next, desktop: action === 'folder' ? false : next.desktop,
        warning: action === 'folder' ? t('folderFailed') : t('recordFailed') } })
    }
  }

  // A lost upload/relink reply can still mean the kernel committed a write.
  async withConversion(work: (signal: AbortSignal, touched: Set<string>) => Promise<void>, cancel?: AbortSignal) {
    const signal = cancel ? AbortSignal.any([cancel, this.lifetime.signal]) : this.lifetime.signal
    if (signal.aborted || this.active || this.snapshot.migration || this.snapshot.converting) return false
    const touched = new Set<string>()
    this.update({ converting: true })
    try {
      // A tab may dismiss its review while workspace identity is still loading.
      await new Promise<void>(resolve => {
        if (signal.aborted) return resolve()
        const finish = () => {
          signal.removeEventListener('abort', finish)
          resolve()
        }
        signal.addEventListener('abort', finish, { once: true })
        void this.restored.then(finish)
      })
      if (!signal.aborted) await work(signal, touched)
      return true
    } finally {
      if (touched.size) this.invalidate(touched)
      this.update({ converting: false })
    }
  }

  private invalidate(paths: Set<string>) {
    const latest = new Map(this.snapshot.latest)
    const previous = new Map(this.snapshot.previous)
    const availability = new Map(this.snapshot.availability)
    for (const path of paths) {
      latest.delete(path)
      previous.delete(path)
      availability.delete(path)
      this.saved.delete(path)
      this.seen.delete(path)
      this.checked.delete(path)
    }
    this.update({ latest, previous, availability, duplicates: undefined, discovery: undefined,
      status: 'idle', scope: undefined, paths: [], issues: [], time: undefined, revision: (this.snapshot.revision ?? 0) + 1 })
    this.persist()
  }

  closeMigration = () => {
    const migration = this.snapshot.migration
    if (migration?.phase === 'history' && migration.publishing) return
    this.migrating?.abort()
    if (migration?.phase === 'running') this.update({ migration: { ...migration, stopping: true } })
    else {
      this.migrating = undefined
      this.update({ migration: undefined })
    }
  }

  cancel = () => {
    if (!this.active || this.active.signal.aborted) return
    this.active.abort()
    this.update({ status: 'canceling' })
  }

  dispose() {
    this.lifetime.abort()
    this.migrating?.abort()
    this.active?.abort()
    this.active = undefined
    this.arrivals.clear()
    this.listeners.clear()
  }
}
