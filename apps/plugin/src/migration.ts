import type { AssetReferencesData } from 'siyuan'
import { desktopReads } from './desktopReads'
import { bounded } from './discovery'
import { evidence, pathKey, propose, selection, type MigrationScope, type Eligible, type MigrationRow } from './migrationRules'
import { automaticReport, type Publication } from './migrationHistory'
import type { Checks, Operation, Snapshot, verdicts } from './migrationEvidence'
import { guard, inspectFiles, record, unchanged, workspace, supportedKernel, type Identity } from './migrationFiles'
import { requestPath } from './usageEvidence'
import { post, readNotebooks } from './workspace'

declare const __PLUGIN_VERSION__: string

type Progress = (message: string) => void
export type Review = {
  scope: MigrationScope
  placed: number
  workspace: string
  backup: string
  rows: MigrationRow[]
  excluded: string[]
  coverage: string
}
type Outcome = { path: string; status: 'done' | 'failed' | 'stopped'; reason: string; checks: Checks }
type Folder = { source: string; backup: string; status: 'moved' | 'kept' | 'restored' | 'unknown'; warning?: string }
type Cleanup = { total: number; folders: Folder[]; warning?: string }
export type Report = { publication?: Publication; rows: Outcome[]; touched: Set<string>; historyPath?: string; issue?: string; cleanup?: Cleanup }
type Books = Awaited<ReturnType<typeof readNotebooks>>
const explain = (error: unknown) => error instanceof Error && error.message || '思源未能完成操作'
const bookScope = (books: Books) => JSON.stringify([...books.values()].map(book => [book.id, book.encrypted]).sort())
// Limit outstanding file mutations independently of the two streaming comparisons.
export const groupSize = 16
export const folderGroupSize = 4
const runRoot = '/asset-hub-backups/'
const original = (row: Eligible) => '/data/' + row.path
const destination = (row: Eligible) => '/data/' + row.target
const parent = (path: string) => path.slice(0, path.lastIndexOf('/'))

const depth = (path: string) => path.split('/').length

function vacated(rows: Outcome[]) {
  const folders = new Set<string>()
  for (const row of rows) {
    if (row.status !== 'done') continue
    for (let path = parent('/data/' + row.path); path.startsWith('/data/assets/'); path = parent(path)) {
      if (folders.has(path)) break
      folders.add(path)
    }
  }
  return [...folders].sort((a, b) => depth(b) - depth(a))
}

// SiYuan lists and stats every sibling for each path check. Balance the
// number of folders and entries per folder, keeping small runs flat.
function page(index: number, total: number) {
  if (total <= 16) return ''
  const size = Math.max(16, Math.ceil(Math.sqrt(total)))
  return String(Math.floor(index / size) + 1).padStart(4, '0') + '/'
}

async function lookup(rows: { path: string; target: string }[], books: Books, signal: AbortSignal) {
  const paths = rows.flatMap(row => [row.path, row.target])
  const data = await post('/api/asset/findAssetReferences', { paths: paths.map(path => requestPath(path)!) }, signal)
  return evidence(paths, data, books)
}

function collisions(rows: MigrationRow[]) {
  const seen = new Set<string>()
  const conflicts = new Set<string>()
  for (const { target } of rows) {
    if (!target) continue
    const key = pathKey(target)
    if (seen.has(key)) conflicts.add(key)
    seen.add(key)
  }
  return conflicts
}

export async function previewMigration(signal: AbortSignal, scope: MigrationScope = 'root', progress?: Progress): Promise<Review> {
  const dir = await workspace(signal)
  const backup = runRoot + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
  const local = await desktopReads(signal, dir, backup)
  const files = inspectFiles(signal, local)
  const { rows, placed } = await files.enumerate(scope)
  const conflicts = collisions(rows)
  for (const row of rows) {
    if (row.target && conflicts.has(pathKey(row.target))) row.reason = '多个文件指向同一目标'
  }
  const candidates = rows.filter((row): row is MigrationRow & { target: string } => !!row.target && !row.reason)
  let processed = 0
  await bounded(candidates, signal, async row => {
    try {
      Object.assign(row, await files.asset(row.path))
      await files.vacant(row.target)
    } catch (error) { row.reason = explain(error) }
    if (++processed % 16 === 0 || processed === candidates.length) progress?.('核对本地文件 ' + processed + ' / ' + candidates.length)
  })
  const ready = candidates.filter(row => !row.reason)
  const books = ready.length ? await readNotebooks(signal).catch(() => undefined) : undefined
  const excluded = [...books?.values() ?? []].filter(book => book.encrypted).map(book => book.name || book.id)
  if (ready.length) {
    progress?.('检查原路径和目标路径的引用…')
    try {
      if (!books) throw new Error('无法读取笔记本列表')
      const checked = await lookup(ready, books, signal)
      for (const row of ready) {
        const source = checked.get(row.path)!
        const target = checked.get(row.target)!
        Object.assign(row, source)
        if (!row.reason) row.reason = target.reason || (target.count !== 0 ? '目标路径已有引用' : undefined)
      }
    } catch (error) {
      for (const row of ready) row.reason = explain(error)
    }
  }
  await guard(dir, signal)
  await local?.revalidate()
  // Keep the reviewed paths and counts fixed while confirmation is pending and during async writes.
  rows.forEach(Object.freeze)
  Object.freeze(rows)
  return Object.freeze({ scope: typeof scope === 'object' ? Object.freeze({ ...scope }) : scope,
    placed, workspace: dir, backup, rows, excluded, coverage: books ? bookScope(books) : '' })
}

async function relink(rows: Eligible[], dryRun: boolean, books: Books, signal: AbortSignal,
  history: (value: string) => void) {
  const mappings = rows.map(row => ({ oldPath: requestPath(row.path)!, newPath: requestPath(row.target)! }))
  // Once a real write is submitted, wait even when the user requests a stop.
  const response = await fetch('/api/asset/relinkAsset', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mappings, dryRun }), signal: dryRun ? signal : undefined,
  })
  const result = await response.json() as { code: number; data?: AssetReferencesData }
  const data = result.data
  if (typeof data?.historyPath === 'string' && data.historyPath) history(data.historyPath)
  if (!response.ok || result.code !== 0 || data?.dryRun !== dryRun || data.items?.length !== rows.length) {
    throw new Error('无法确认引用改写结果')
  }
  return evidence(rows.map(row => row.path), data, books, new Map(rows.map((row, i) => [row.path, mappings[i].newPath])))
}

export async function executeMigration(review: Review, selected: ReadonlySet<string>, stop: AbortSignal,
  progress?: Progress, lifetime = stop, cleanup = false): Promise<Report> {
  const signal = AbortSignal.any([stop, lifetime])
  const { files } = selection(review.rows, selected)
  const { workspace: dir, backup } = review
  const manifest = backup + '/manifest.json'
  const report: Report = { rows: [], touched: new Set() }
  if (!files.length) return report
  const folderLimit = cleanup ? files.reduce((sum, row) => sum + row.path.split('/').length - 2, 0) : 0
  const recordLimit = 4 + 2 * (Math.ceil(files.length / groupSize) + folderLimit)
  const results = new Map(files.map(row => [row.path, {
    path: row.path, status: 'stopped', reason: '尚未执行', checks: {},
  } as Outcome]))
  report.rows = [...results.values()]
  const copies = new Map<string, Identity>()
  const stage = (row: Eligible) => backup + '/stage/' + row.path.split('/').at(-1)!
  // Assign paths before any filtering so skipped rows never shift the manifest.
  const originals = new Map(files.map((row, i) => [row.path, backup + '/originals/' + page(i, files.length) + row.path.split('/').at(-1)!]))
  const saved = (row: Eligible) => originals.get(row.path)!
  const mappings = files.map(row => ({
    source: original(row), target: destination(row), stage: stage(row), backup: saved(row),
    size: row.size, updated: row.statUpdated, created: row.created, count: row.count,
  }))
  let local: Awaited<ReturnType<typeof desktopReads>>
  async function pass(request: AbortSignal) {
    return inspectFiles(request, await local?.revalidate(request))
  }
  const snapshot: Snapshot = { events: [], warnings: [] }
  const batch = { workspace: dir, id: backup.slice(runRoot.length) }
  let plan: object | undefined
  type Result = keyof typeof verdicts
  function mark(row: Eligible, operation: Operation, result: Result = 'pending') {
    results.get(row.path)!.checks[operation] = { time: Date.now(), result }
  }
  function diagnostic(error: unknown): Result {
    if (explain(error).startsWith('文件在检查后已变化 ')) return 'changed'
    switch (explain(error)) {
      case '副本与原件内容不符': return 'mismatch'
      case '副本与原件大小不符': return 'size'
      case '无法确认引用改写结果': return 'invalid'
      default: return 'failed'
    }
  }
  let step = 0
  let recorded: number | undefined
  async function requireManifest(files: ReturnType<typeof inspectFiles>) {
    if ((await files.inspect(manifest, 'file'))?.updated !== recorded) throw new Error('恢复清单已变化')
  }
  async function checkpoint(phase: string, details: object, stop = signal) {
    const before = await pass(stop)
    await requireManifest(before)
    const folder = backup + '/progress/' + page(step, recordLimit)
    const path = folder + String(++step).padStart(8, '0') + '.json'
    // Rows keep changing after each checkpoint. Retain only the confirmed snapshot.
    const data = structuredClone({ phase, time: Date.now(), historyPath: report.historyPath, ...details })
    const file = path.slice(backup.length + 1)
    try {
      await record(dir, path, data, stop, pass, before)
      snapshot.events.push({ file, data })
    } catch (error) {
      // A stop can arrive between a successful write and the confirming read.
      // Preserve the intended sequence without claiming the event was persisted.
      snapshot.events.push({ file })
      snapshot.warnings.push('未能确认进度记录 `' + file + '` 的写入结果，请检查该文件。')
      throw error
    }
  }
  function fail(row: Eligible, reason: string) {
    Object.assign(results.get(row.path)!, { status: 'failed', reason })
  }
  function pending(row: Eligible) {
    return results.get(row.path)!.status === 'stopped'
  }
  async function notebooks() {
    const books = await readNotebooks(signal)
    if (bookScope(books) !== review.coverage) throw new Error('笔记本范围已变化，请重新预览')
    return books
  }
  async function recheck(rows: Eligible[], applied: boolean) {
    const op = applied ? 'verified' : recorded === undefined ? 'initial' : 'references'
    rows.forEach(row => mark(row, op))
    const books = await notebooks()
    const checked = await lookup(rows, books, signal)
    for (const row of rows) {
      const before = checked.get(applied ? row.target : row.path)!
      const after = checked.get(applied ? row.path : row.target)!
      const matches = before.locations === row.locations && after.count === 0
      mark(row, op, matches ? 'ok' : 'incomplete')
      if (!matches) {
        fail(row, before.reason || after.reason || (applied ? '改写后引用位置不符，请核对两处路径' : '引用已变化，请重新预览'))
      }
    }
    return rows.filter(pending)
  }
  // SiYuan 3.9.1 preflight resolves paths without editing references.
  // Pin identities here, then require byte equality at both write boundaries.
  async function inspectCopies(group: Eligible[]) {
    const before = await pass(signal)
    await perFile(group, async row => {
      unchanged(row, await before.asset(row.path))
      const copy = await before.asset(row.target)
      if (row.size !== copy.size) throw new Error('副本与原件大小不符')
      copies.set(row.path, copy)
    }, signal, 'metadata')
  }

  async function checkCopies(group: Eligible[], backup = false) {
    const before = await pass(signal)
    // Each pair holds two streams. Share only directory evidence within
    // this read pass, keeping fresh metadata checks before opening files.
    for (let i = 0; i < group.length; i += 2) {
      signal.throwIfAborted()
      await perFile(group.slice(i, i + 2), async row => {
        unchanged(row, await before.asset(row.path))
        const copy = copies.get(row.path)!
        unchanged(copy, await before.asset(row.target))
        await before.verify(row, copy)
      }, signal, backup ? 'comparison' : 'content')
    }
    signal.throwIfAborted()
    const after = await pass(signal)
    await perFile(group.filter(pending), async row => {
      unchanged(row, await after.asset(row.path))
      unchanged(copies.get(row.path)!, await after.asset(row.target))
      if (backup) await after.inspect(saved(row), 'absent')
    }, signal, backup ? 'destination' : 'identity')
    if (backup) await requireManifest(after)
  }

  // A single failed validation never authorizes moving that source. In
  // particular, an updated count is not evidence of preserved occurrences.
  async function rewrite(rows: Eligible[], dry: boolean) {
    const books = await notebooks()
    if (!dry) await checkpoint('before-relink', { paths: rows.map(row => row.path),
      checks: rows.map(row => ({ path: row.path, checks: results.get(row.path)!.checks })) })
    await guard(dir, signal)
    signal.throwIfAborted()
    if (!dry) for (const row of rows) results.get(row.path)!.reason = '改写可能已发生，请核对两处路径'
    const op = dry ? 'preflight' : 'relink'
    rows.forEach(row => mark(row, op))
    const checked = await relink(rows, dry, books, signal, path => { report.historyPath = path }).catch(error => {
      if (diagnostic(error) === 'invalid') rows.forEach(row => mark(row, op, 'invalid'))
      throw error
    })
    for (const row of rows) {
      const item = checked.get(row.path)
      mark(row, op, item?.locations === row.locations ? 'ok' : 'incomplete')
      if (item?.locations !== row.locations) fail(row, item?.reason || '改写返回的引用位置不符')
    }
    if (!dry) await checkpoint('relink-response', { rows: report.rows }, lifetime)
    return rows.filter(pending)
  }

  // Use an independent signal only for mutations already being submitted.
  const submitted = new AbortController().signal
  async function groups(rows: Eligible[], label: string, run: (group: Eligible[]) => Promise<void>) {
    for (let i = 0; i < rows.length; i += groupSize) {
      const group = rows.slice(i, i + groupSize)
      progress?.(label + ' · 已处理 ' + i + ' / ' + rows.length + ' · 本组 ' + group.length + ' 项')
      signal.throwIfAborted()
      await run(group)
      signal.throwIfAborted()
    }
    if (rows.length) progress?.(label + ' · 已处理 ' + rows.length + ' / ' + rows.length)
  }

  // Catch inside each task so one rejection cannot release the migration
  // lock before every submitted operation in this wave has settled.
  async function perFile(rows: Eligible[], task: (row: Eligible, result: Outcome) => Promise<void>, active = signal, op?: Operation) {
    await Promise.all(rows.map(async row => {
      if (active.aborted) return
      const result = results.get(row.path)!
      try {
        if (op) mark(row, op)
        await task(row, result)
        if (op) mark(row, op, 'ok')
      } catch (error) {
        if (op && !active.aborted && op !== 'stage' && op !== 'place') mark(row, op, diagnostic(error))
        if (!active.aborted) fail(row, result.reason + ' · ' + explain(error))
      }
    }))
    return rows.filter(pending)
  }

  async function place(group: Eligible[]) {
    for (const publish of [false, true]) {
      const before = await pass(signal)
      group = await perFile(group, async row => {
        unchanged(row, await before.asset(row.path))
        await before.vacant(row.target)
        await before.inspect(stage(row), publish ? 'file' : 'absent')
      }, signal, publish ? 'placement' : 'staging')
      await requireManifest(before)
      await guard(dir, signal)
      // Both kernel endpoints use MkdirAll for missing parents. Each
      // request owns a distinct filename even in a shared new directory.
      group = await perFile(group, async (row, result) => {
        if (publish) {
          report.touched.add(row.path)
          report.touched.add(row.target)
          result.reason = '副本可能已写入目标'
          await post('/api/file/renameFile', { path: stage(row), newPath: destination(row) }, submitted)
          result.reason = '已放置副本，尚未改写'
        } else {
          result.reason = '暂存结果待核实'
          await post('/api/file/workspaceCopyFiles', { srcs: [original(row)], destDir: backup + '/stage' }, submitted)
          result.reason = '已暂存，尚未放置副本'
        }
      }, signal, publish ? 'place' : 'stage')
      signal.throwIfAborted()
      if (!group.length) return
    }
  }

  async function backUp(group: Eligible[]) {
    const paths = group.map(row => row.path)
    await checkpoint('before-backup', paths.length === 1 ? { path: paths[0] } : { paths })
    try {
      await checkCopies(group, true)
      await guard(dir, signal)
      const attempted: Eligible[] = []
      await perFile(group.filter(pending), async (row, result) => {
        if (signal.aborted) return
        attempted.push(row)
        mark(row, 'move')
        result.reason = '移动结果未知，请核对原路径与备份'
        await post('/api/file/renameFile', { path: original(row), newPath: saved(row) }, submitted)
        mark(row, 'move', 'ok')
      }, lifetime)
      await guard(dir, lifetime)
      const after = await pass(lifetime)
      await perFile(attempted, async (row, result) => {
        await after.inspect(saved(row), 'file')
        await after.inspect(original(row), 'absent')
        unchanged(copies.get(row.path)!, await after.asset(row.target))
        if (pending(row)) {
          result.status = 'done'
          result.reason = '已迁移并备份'
        }
      }, lifetime, 'backup')
    } finally {
      if (!lifetime.aborted) {
        const outcomes = paths.map(path => results.get(path)!)
        await checkpoint('backup-result', outcomes.length === 1 ? { result: outcomes[0] } : { results: outcomes }, lifetime)
      }
    }
  }

  async function moveFolder(folder: Folder) {
    const { source, backup } = folder
    const before = await pass(signal)
    await requireManifest(before)
    await before.inspect(backup, 'absent')
    await guard(dir, signal)
    if (!await before.empty(source)) {
      folder.status = 'kept'
      return
    }
    signal.throwIfAborted()
    lifetime.throwIfAborted()
    // A lost reply can still leave a directory (and a concurrent writer's
    // files) in backup. Finish checking it even after a user stop.
    const acknowledged = await post('/api/file/renameFile', { path: source, newPath: backup }, submitted)
      .then(() => true, () => false)
    await guard(dir, lifetime)
    const after = await pass(lifetime)
    await after.inspect(parent(source), 'folder')
    await after.inspect(source, 'absent')
    const empty = await after.empty(backup)
    // Without an acknowledgement, a populated destination could belong to
    // another writer. Never move it back on the strength of its path alone.
    if (!acknowledged) throw new Error('未收到目录移动确认')
    if (!empty) {
      const restore = await pass(lifetime)
      await requireManifest(restore)
      await restore.inspect(backup, 'folder')
      await restore.inspect(parent(source), 'folder')
      await restore.inspect(source, 'absent')
      await guard(dir, lifetime)
      lifetime.throwIfAborted()
      const restored = await post('/api/file/renameFile', { path: backup, newPath: source }, submitted)
        .then(() => true, () => false)
      await guard(dir, lifetime)
      const fresh = await pass(lifetime)
      await fresh.inspect(backup, 'absent')
      if (await fresh.empty(source) || !restored) throw new Error('无法确认目录恢复结果')
      folder.status = 'restored'
      throw new Error('移动时发现新增内容，目录已恢复到原处')
    }
    folder.status = 'moved'
  }
  async function cleanFolders() {
    const paths = vacated(report.rows)
    const result: Cleanup = { total: paths.length, folders: [] }
    report.cleanup = result
    for (let start = 0; start < paths.length;) {
      signal.throwIfAborted()
      const level = depth(paths[start])
      const group: Folder[] = []
      for (const source of paths.slice(start, start + folderGroupSize)) {
        if (depth(source) !== level) break
        const index = start + group.length + 1
        group.push({ source, backup: backup + '/empty-folders/' + String(index).padStart(8, '0'), status: 'unknown' })
      }
      progress?.('清理空目录 · 已处理 ' + start + ' / ' + paths.length + ' · 本组 ' + group.length + ' 项')
      result.folders.push(...group)
      const before = await pass(signal)
      await Promise.all(group.map(async folder => {
        try {
          if (!await before.empty(folder.source)) folder.status = 'kept'
        } catch (error) { folder.warning = explain(error) }
      }))
      const planned = group.filter(folder => folder.status !== 'kept' && !folder.warning)
      if (planned.length) {
        const folders = planned.map(({ source, backup }) => ({ source, backup }))
        try {
          await checkpoint('before-folder', folders.length === 1 ? folders[0] : { folders })
          // Every submitted move owns its verification and recovery, even
          // when another member fails or the user stops the run.
          await Promise.all(planned.map(async folder => {
            try {
              await moveFolder(folder)
            } catch (error) {
              folder.warning = lifetime.aborted ? '目录移动结果待核实' : explain(error)
            }
          }))
        } catch (error) {
          for (const folder of planned) folder.warning = explain(error)
        }
      }
      const warnings = group.filter(folder => folder.warning)
      if (warnings.length) result.warning = warnings.length + ' 个目录需要核对'
      if (!lifetime.aborted && (planned.length || warnings.length)) {
        try {
          await checkpoint('folder-result', group.length === 1
            ? { folder: group[0], warning: group[0].warning } : { folders: group }, lifetime)
        } catch {
          result.warning = [result.warning, '未能确认目录处理记录'].filter(Boolean).join(' · ')
          for (const folder of group) folder.warning ??= '未能确认目录处理记录'
        }
      }
      if (result.warning) break
      start += group.length
    }
    signal.throwIfAborted()
  }
  try {
    progress?.('复核工作空间、文件和引用…')
    const conflicts = collisions(review.rows)
    const scope = review.scope
    if (!/^\/asset-hub-backups\/[0-9a-f]{32}$/.test(backup) || files.length !== selected.size
      || results.size !== selected.size || files.some(({ path, target }) => {
        const inScope = scope === 'recursive' || (scope === 'root' ? path.split('/').length === 2 : scope.path === path)
        return !inScope || propose(path).target !== target || path === target || conflicts.has(pathKey(target))
      })) {
      throw new Error('预览数据无效')
    }
    await guard(dir, signal)
    local = await desktopReads(signal, dir, backup)
    // Check ancestors again before the first reference lookup and manifest write.
    // The copy loop repeats these checks because other files can change mid-run.
    const before = await pass(signal)
    await bounded(files, signal, async row => {
      try {
        unchanged(row, await before.asset(row.path))
        await before.vacant(row.target)
        mark(row, 'source', 'ok')
      } catch (error) {
        mark(row, 'source', diagnostic(error))
        fail(row, explain(error))
      }
    })
    let rows = files.filter(pending)
    if (!rows.length) return report
    rows = await recheck(rows, false)
    if (!rows.length) return report
    await (await pass(signal)).inspect(backup, 'absent')
    plan = { workspace: dir, time: Date.now(), mappings, environment: {
      plugin: __PLUGIN_VERSION__, kernel: supportedKernel, scope: typeof scope === 'object' ? 'single' : scope,
      cleanup, read: local ? 'local' : 'api',
    } }
    recorded = await record(dir, manifest, plan, signal, pass)
    await groups(rows, '放置副本', place)
    progress?.('记录副本放置结果…')
    await checkpoint('copies', { rows: report.rows })
    await groups(rows.filter(pending), '核对副本路径和元数据', inspectCopies)
    rows = rows.filter(pending)
    if (rows.length) {
      progress?.('预检引用改写…')
      rows = await rewrite(rows, true)
    }
    if (rows.length) {
      progress?.('复核改写前的引用位置…')
      rows = await recheck(rows, false)
      await groups(rows, '改写前比对文件内容', checkCopies)
      rows = rows.filter(pending)
    }
    if (rows.length) {
      progress?.('正在改写引用，请勿编辑或同步…')
      rows = await rewrite(rows, false)
      progress?.('重新检查原路径和目标路径…')
      rows = await recheck(rows, true)
    }
    await groups(rows, '比对文件内容并备份原件', backUp)
    if (folderLimit) await cleanFolders()
  } catch (error) {
    report.issue = signal.aborted ? '已停止，已提交的操作不会撤销' : explain(error)
    if (!signal.aborted) for (const row of files.filter(pending)) fail(row, results.get(row.path)!.reason + ' · ' + report.issue)
  }
  if (plan && recorded != null && !lifetime.aborted) {
    try {
      progress?.('保存迁移结果…')
      await checkpoint('end', { rows: report.rows, issue: report.issue, cleanup: report.cleanup, stopRequested: stop.aborted }, lifetime)
    } catch {
      report.publication = { available: false, warning: '未确认结束记录，未生成报告。' }
      report.issue = [report.issue, '未能确认最终记录，请检查恢复清单和文件'].filter(Boolean).join(' · ')
      return report
    }
    try {
      report.publication = await automaticReport(batch, plan, snapshot, lifetime)
    } catch {
      report.publication = { available: false, warning: '未能生成迁移报告。' }
    }
  }
  return report
}
