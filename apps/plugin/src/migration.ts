import type { AssetReferencesData } from 'siyuan'
import { bounded } from './discovery'
import { evidence, propose, selection, type Eligible, type MigrationRow } from './migrationRules'
import { guard, inspectFiles, record, unchanged, verify, workspace, type Identity } from './migrationFiles'
import { requestPath } from './usageEvidence'
import { post, readNotebooks } from './workspace'

type Progress = (message: string) => void
export type Review = {
  workspace: string
  backup: string
  rows: MigrationRow[]
  excluded: string[]
  coverage: string
}
type Outcome = { path: string; status: 'done' | 'failed' | 'stopped'; reason: string }
export type Report = { rows: Outcome[]; touched: Set<string>; historyPath?: string; issue?: string }
type Books = Awaited<ReturnType<typeof readNotebooks>>
const explain = (error: unknown) => error instanceof Error && error.message || '思源未能完成操作'
const scope = (books: Books) => JSON.stringify([...books.values()].map(book => [book.id, book.encrypted]).sort())
const runRoot = '/asset-hub-backups/'
const original = (row: Eligible) => '/data/' + row.path
const destination = (row: Eligible) => '/data/' + row.target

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

export async function previewMigration(signal: AbortSignal, progress?: Progress): Promise<Review> {
  const dir = await workspace(signal)
  const backup = runRoot + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
  const files = inspectFiles(signal)
  const root = await files.root()
  const rows = root.filter(entry => entry.isDir !== true || entry.isSymlink !== false).map(entry => propose(entry.name))
  const books = await readNotebooks(signal).catch(() => undefined)
  const excluded = [...books?.values() ?? []].filter(book => book.encrypted).map(book => book.name || book.id)
  const candidates = rows.filter((row): row is MigrationRow & { target: string } => !!row.target)
  let processed = 0
  await bounded(candidates, signal, async row => {
    try {
      Object.assign(row, await files.asset(row.path))
      await files.vacant(row.target)
    } catch (error) { row.reason = explain(error) }
    if (++processed % 16 === 0 || processed === candidates.length) progress?.('核对本地文件 ' + processed + ' / ' + candidates.length)
  })
  const ready = candidates.filter(row => !row.reason)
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
  return { workspace: dir, backup, rows, excluded, coverage: books ? scope(books) : '' }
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

export async function executeMigration(review: Review, selected: ReadonlySet<string>, signal: AbortSignal,
  progress?: Progress, lifetime = signal): Promise<Report> {
  const { files } = selection(review.rows, selected)
  const { workspace: dir, backup } = review
  const manifest = backup + '/manifest.json'
  const report: Report = { rows: [], touched: new Set() }
  if (!files.length) return report
  const results = new Map(files.map(row => [row.path, {
    path: row.path, status: 'stopped', reason: '尚未执行',
  } as Outcome]))
  report.rows = [...results.values()]
  const copies = new Map<string, Identity>()
  const stage = (row: Eligible) => backup + '/stage/' + row.path.slice(7)
  // Assign paths before any filtering so skipped rows never shift the manifest.
  const originals = new Map(files.map((row, i) => [row.path, backup + '/originals/' + page(i, files.length) + row.path.slice(7)]))
  const saved = (row: Eligible) => originals.get(row.path)!
  const mappings = files.map(row => ({
    source: original(row), target: destination(row), stage: stage(row), backup: saved(row),
    size: row.size, updated: row.statUpdated, created: row.created, count: row.count,
  }))
  let step = 0
  let recorded: number | undefined
  async function requireManifest(files: ReturnType<typeof inspectFiles>) {
    if ((await files.inspect(manifest, 'file'))?.updated !== recorded) throw new Error('恢复清单已变化')
  }
  async function checkpoint(phase: string, details: object, stop = signal) {
    const before = inspectFiles(stop)
    await requireManifest(before)
    // Four run-wide records plus two per original, including the final report.
    const folder = backup + '/progress/' + page(step, 4 + 2 * files.length)
    return record(dir, folder + String(++step).padStart(8, '0') + '.json',
      { phase, time: Date.now(), historyPath: report.historyPath, ...details }, stop, before)
  }
  function fail(row: Eligible, reason: string) {
    Object.assign(results.get(row.path)!, { status: 'failed', reason })
  }
  function pending(row: Eligible) {
    return results.get(row.path)!.status === 'stopped'
  }
  async function notebooks() {
    const books = await readNotebooks(signal)
    if (scope(books) !== review.coverage) throw new Error('笔记本范围已变化，请重新预览')
    return books
  }
  async function recheck(rows: Eligible[], applied: boolean) {
    const books = await notebooks()
    const checked = await lookup(rows, books, signal)
    for (const row of rows) {
      const before = checked.get(applied ? row.target : row.path)!
      const after = checked.get(applied ? row.path : row.target)!
      if (before.locations !== row.locations || after.count !== 0) {
        fail(row, before.reason || after.reason || (applied ? '改写后引用位置不符，请核对两处路径' : '引用已变化，请重新预览'))
      }
    }
    return rows.filter(pending)
  }
  async function checkCopies(rows: Eligible[], label: string) {
    let checked = 0
    const show = () => progress?.(label + ' ' + checked + ' / ' + rows.length)
    if (rows.length) show()
    // Each comparison holds two body streams. Leave connections available
    // for metadata checks and the host. Only share the initial directory pass.
    for (let i = 0; i < rows.length; i += 2) {
      signal.throwIfAborted()
      const before = inspectFiles(signal)
      await Promise.all(rows.slice(i, i + 2).map(async row => {
        try {
          const copy = await verify(row, row.target, signal, copies.get(row.path), before)
          copies.set(row.path, copy)
        } catch (error) {
          signal.throwIfAborted()
          fail(row, explain(error))
        }
        checked++
        show()
      }))
    }
    return rows.filter(pending)
  }
  // A single failed validation never authorizes moving that source. In
  // particular, an updated count is not evidence of preserved occurrences.
  async function rewrite(rows: Eligible[], dry: boolean) {
    const books = await notebooks()
    if (!dry) await checkpoint('before-relink', { paths: rows.map(row => row.path) })
    await guard(dir, signal)
    signal.throwIfAborted()
    if (!dry) for (const row of rows) results.get(row.path)!.reason = '改写可能已发生，请核对两处路径'
    const checked = await relink(rows, dry, books, signal, path => { report.historyPath = path })
    for (const row of rows) {
      const item = checked.get(row.path)
      if (item?.locations !== row.locations) fail(row, item?.reason || '改写返回的引用位置不符')
    }
    if (!dry) await checkpoint('relink-response', { rows: report.rows }, lifetime)
    return rows.filter(pending)
  }

  // Use an independent signal only for mutations already being submitted.
  const submitted = new AbortController().signal
  try {
    progress?.('复核工作空间、文件和引用…')
    if (!/^\/asset-hub-backups\/[0-9a-f]{32}$/.test(backup) || files.length !== selected.size
      || files.some(row => propose(row.path.slice(7)).target !== row.target || !row.path.startsWith('assets/'))) {
      throw new Error('预览数据无效')
    }
    await guard(dir, signal)
    let rows = await recheck(files, false)
    if (!rows.length) return report
    await inspectFiles(signal).inspect(backup, 'absent')
    recorded = await record(dir, manifest, { workspace: dir, time: Date.now(), mappings }, signal)
    for (const [index, row] of rows.entries()) {
      progress?.('放置副本 ' + (index + 1) + ' / ' + rows.length)
      const result = results.get(row.path)!
      try {
        const files = inspectFiles(signal)
        unchanged(row, await files.asset(row.path))
        await files.vacant(row.target)
        await files.inspect(stage(row), 'absent')
        await requireManifest(files)
        await guard(dir, signal)
        signal.throwIfAborted()
        result.reason = '暂存结果待核实'
        await post('/api/file/workspaceCopyFiles', { srcs: [original(row)], destDir: backup + '/stage' }, submitted)
        const fresh = inspectFiles(signal)
        await requireManifest(fresh)
        await fresh.inspect(stage(row), 'file')
        unchanged(row, await fresh.asset(row.path))
        await fresh.vacant(row.target)
        await guard(dir, signal)
        signal.throwIfAborted()
        report.touched.add(row.path)
        report.touched.add(row.target)
        result.reason = '副本可能已写入目标'
        await post('/api/file/renameFile', { path: stage(row), newPath: destination(row) }, submitted)
        result.reason = '已放置副本，尚未改写'
      } catch (error) {
        signal.throwIfAborted()
        fail(row, result.reason + ' · ' + explain(error))
      }
    }
    progress?.('记录副本放置结果…')
    await checkpoint('copies', { rows: report.rows })
    rows = await checkCopies(rows.filter(pending), '校验副本内容')
    if (rows.length) {
      progress?.('预检引用改写…')
      rows = await rewrite(rows, true)
    }
    if (rows.length) {
      progress?.('复核改写前的引用位置…')
      rows = await checkCopies(await recheck(rows, false), '改写前复核副本')
    }
    if (rows.length) {
      progress?.('正在改写引用，请勿编辑或同步…')
      rows = await rewrite(rows, false)
      progress?.('重新检查原路径和目标路径…')
      rows = await recheck(rows, true)
    }
    for (const [i, row] of rows.entries()) {
      progress?.('核验并备份原件 ' + (i + 1) + ' / ' + rows.length)
      const result = results.get(row.path)!
      await checkpoint('before-backup', { path: row.path })
      try {
        await verify(row, row.target, signal, copies.get(row.path))
        const before = inspectFiles(signal)
        await before.inspect(saved(row), 'absent')
        await requireManifest(before)
        await guard(dir, signal)
        signal.throwIfAborted()
        result.reason = '移动结果未知，请核对原路径与备份'
        await post('/api/file/renameFile', { path: original(row), newPath: saved(row) }, submitted)
        const fresh = inspectFiles(signal)
        await fresh.inspect(saved(row), 'file')
        await fresh.inspect(original(row), 'absent')
        unchanged(copies.get(row.path)!, await fresh.asset(row.target))
        result.status = 'done'
        result.reason = '已迁移并备份'
      } catch (error) {
        signal.throwIfAborted()
        fail(row, result.reason + ' · ' + explain(error))
      }
      await checkpoint('backup-result', { result })
    }
  } catch (error) {
    report.issue = signal.aborted ? '已停止，已提交的操作不会撤销' : explain(error)
    if (!signal.aborted) for (const row of files.filter(pending)) fail(row, results.get(row.path)!.reason + ' · ' + report.issue)
  }
  if (recorded != null && !lifetime.aborted) {
    try {
      progress?.('保存迁移结果…')
      await checkpoint('end', { rows: report.rows, issue: report.issue }, lifetime)
    } catch {
      report.issue = [report.issue, '未能确认最终记录，请检查恢复清单和文件'].filter(Boolean).join(' · ')
    }
  }
  return report
}
