import { t } from './migrationMessages'
import { desktopReads } from './desktopReads'
import { guard, inspectFiles, workspace } from './migrationFiles'
import { backupRoot, batchID, batchPath, location, parseManifest, type Batch, type Snapshot } from './migrationEvidence'
import { renderReport } from './migrationReport'
import { pathKey } from './migrationRules'
import { post } from './workspace'

type Pass = ReturnType<typeof inspectFiles>
export type HistoryEntry = Batch & { time?: number; count: number; bytes?: number; available: boolean }
export type History = { entries: HistoryEntry[]; skipped: number }
export type Publication = { available: boolean; warning?: string }
const limit = 16 * 1024 * 1024

// Bound decoded bytes, including compressed responses. Missing files can return JSON with 202.
async function read(path: string, signal: AbortSignal, budget?: { remaining: number }) {
  const response = await fetch('/api/file/getFile', {
    method: 'POST', body: JSON.stringify({ path }), headers: { 'Content-Type': 'application/json' },
    cache: 'no-store', redirect: 'error', signal,
  })
  if (!response.body || response.status !== 200 || response.redirected || response.headers.has('content-range')) {
    await response.body?.cancel()
    throw new Error()
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let text = ''
  let size = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (budget) budget.remaining -= value.byteLength
      if (size > limit || (budget && budget.remaining < 0)) throw new Error()
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    await reader.cancel()
  }
}

async function exists(files: Pass, path: string, type: 'folder' | 'file') {
  const { index } = await files.list(path.slice(0, path.lastIndexOf('/')) || '/')
  if (!index.has(pathKey(path.split('/').at(-1)!))) return false
  await files.inspect(path, type)
  return true
}

async function manifest(batch: Batch, files: Pass, signal: AbortSignal) {
  const path = batchPath(batch) + '/manifest.json'
  await files.inspect(path, 'file')
  const text = await read(path, signal)
  return { text, plan: parseManifest(batch, JSON.parse(text)) }
}

export async function history(signal: AbortSignal): Promise<History> {
  const dir = await workspace(signal)
  const files = inspectFiles(signal)
  const entries: HistoryEntry[] = []
  let skipped = 0
  if (await exists(files, backupRoot, 'folder')) {
    const listing = await files.list(backupRoot)
    for (const { name: id } of listing.entries) {
      signal.throwIfAborted()
      if (!batchID.test(id)) { skipped++; continue }
      const batch = { workspace: dir, id }
      try {
        const { plan } = await manifest(batch, files, signal)
        const available = await exists(files, batchPath(batch) + '/report.md', 'file')
        entries.push({ ...batch, time: plan.time, bytes: plan.bytes, count: plan.mappings.length, available })
      } catch { skipped++ }
    }
  }
  await guard(dir, signal)
  return { entries: entries.sort((a, b) => (b.time ?? 0) - (a.time ?? 0)), skipped }
}

export async function readReport(batch: Batch, signal: AbortSignal) {
  await guard(batch.workspace, signal)
  const path = batchPath(batch) + '/report.md'
  await inspectFiles(signal).inspect(path, 'file')
  const text = await read(path, signal)
  await guard(batch.workspace, signal)
  if (!text.trim()) throw new Error()
  return text
}

export async function canOpenBatch(batch: Batch, signal: AbortSignal) {
  const local = await desktopReads(signal, batch.workspace, batchPath(batch))
  return typeof local?.shell()?.openPath === 'function'
}

export async function openBatch(batch: Batch, signal: AbortSignal) {
  const path = batchPath(batch)
  const local = await desktopReads(signal, batch.workspace, path)
  if (!local) throw new Error()
  await inspectFiles(signal).inspect(path, 'folder')
  await local.directory(path)
  await guard(batch.workspace, signal)
  local.check()
  if (await local.shell().openPath(local.root + path.replaceAll('/', '\\')) !== '') throw new Error()
}

// Only guarded directory listings supply read paths. No paths from JSON are used for I/O.
async function listing(batch: Batch, signal: AbortSignal) {
  await guard(batch.workspace, signal)
  const files = inspectFiles(signal)
  const base = batchPath(batch)
  const source = await manifest(batch, files, signal)
  await files.inspect(base + '/report.md', 'absent')
  const paths = new Map<number, string | null>()
  const signature: string[] = []
  const warnings = new Set<string>()
  async function scan(folder: string) {
    const { entries } = await files.list(base + '/' + folder)
    for (const entry of entries) {
      const file = folder + '/' + entry.name
      signature.push(JSON.stringify([file, entry.updated, entry.isDir, entry.isSymlink]))
      if (signature.length > 20000) throw new Error()
      const page = folder === 'progress' && /^\d{4}$/.test(entry.name)
      if (!page && !/^\d{8}\.json$/.test(entry.name)) {
        warnings.add(t('unsupportedEntry'))
        continue
      }
      try {
        await files.inspect(base + '/' + file, page ? 'folder' : 'file')
      } catch {
        warnings.add(t('invalidEntry'))
        continue
      }
      if (page) await scan(file)
      else {
        const seq = Number(entry.name.slice(0, 8))
        if (paths.has(seq)) {
          warnings.add(t('duplicateEntry'))
          paths.set(seq, null)
        } else if (seq) paths.set(seq, file)
        else warnings.add(t('invalidSequence'))
      }
    }
  }
  if (await exists(files, base + '/progress', 'folder')) await scan('progress')
  return { ...source, signature: signature.sort().join('\n'), warnings: [...warnings],
    paths: [...paths].sort(([a], [b]) => a - b).flatMap(([, file]) => file ? [file] : []) }
}

export async function prepareRebuild(batch: Batch, signal: AbortSignal) {
  const source = await listing(batch, signal)
  const snapshot: Snapshot = { events: [], warnings: source.warnings }
  const budget = { remaining: limit * 4 }
  for (const file of source.paths) {
    signal.throwIfAborted()
    const path = batchPath(batch) + '/' + file
    try {
      if (budget.remaining <= 0) throw new Error()
      await inspectFiles(signal).inspect(path, 'file')
      const text = await read(path, signal, budget)
      snapshot.events.push({ file, data: JSON.parse(text) })
    } catch {
      snapshot.events.push({ file })
      snapshot.warnings.push(t('unreadableEntry'))
    }
  }
  await guard(batch.workspace, signal)
  const report = renderReport(source.plan, snapshot, true)
  async function publish(active: AbortSignal) {
    const unchanged = async () => {
      const next = await listing(batch, active)
      if (next.text !== source.text || next.signature !== source.signature) throw new Error()
    }
    return publishReport(batch, report.text, active, unchanged)
  }
  return { complete: report.complete, publish }
}

export async function automaticReport(batch: Batch, source: object, snapshot: Snapshot, signal: AbortSignal) {
  const plan = parseManifest(batch, source)
  const expected = JSON.stringify(source, null, 2)
  return publishReport(batch, renderReport(plan, snapshot, false).text, signal, async () => {
    await guard(batch.workspace, signal)
    const current = await manifest(batch, inspectFiles(signal), signal)
    if (current.text !== expected) throw new Error()
  })
}

async function publishReport(batch: Batch, text: string, signal: AbortSignal, unchanged: () => Promise<void>): Promise<Publication> {
  const base = batchPath(batch)
  const temp = base + '/report-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('') + '.tmp'
  const target = base + '/report.md'
  const file = new Blob([text])
  let attempted = false
  async function check(kind: 'absent' | 'file') {
    const files = inspectFiles(signal)
    await files.inspect(base + '/manifest.json', 'file')
    await files.inspect(target, 'absent')
    await files.inspect(temp, kind)
    await guard(batch.workspace, signal)
  }
  try {
    if (file.size > limit) return { available: false, warning: t('reportSize') }
    await unchanged()
    await check('absent')
    const form = new FormData()
    form.append('path', temp)
    form.append('file', file, temp.split('/').at(-1))
    signal.throwIfAborted()
    attempted = true
    const response = await fetch('/api/file/putFile', { method: 'POST', body: form })
    if (!response.ok || (await response.json()).code !== 0) throw new Error()
    await inspectFiles(signal).inspect(temp, 'file')
    if (await read(temp, signal) !== text) throw new Error()
    await unchanged()
    await check('file')
    // SiYuan 3.9.1 refuses an occupied destination. Wait through unload
    // for submitted writes, but never start the next mutation after unload.
    signal.throwIfAborted()
    await post('/api/file/renameFile', { path: temp, newPath: target }, new AbortController().signal)
    if (await readReport(batch, signal) !== text) throw new Error()
    return { available: true }
  } catch {
    const warning = attempted ? t('reportTemp', { path: location(batch) + temp.slice(base.length) })
      : t('reportUnavailable')
    return { available: false, warning }
  }
}
