import type { DirectoryEntry } from 'siyuan'
import type { DesktopReads } from './desktopReads'
import { safeSegment } from './assets'
import { negativeStat } from './discovery'
import { equal } from './duplicates'
import { localReader, post } from './workspace'
import { pathKey as key, safeName, propose, type MigrationRow, type MigrationScope } from './migrationRules'

async function directory(path: string, signal: AbortSignal, local?: DesktopReads) {
  const entries = local ? await local.directory(path) : await post('/api/file/readDir', { path }, signal)
  if (!Array.isArray(entries)) throw new Error('无法读取目录 ' + path)
  const index = new Map<string, DirectoryEntry | null>()
  function add(name: string, entry: DirectoryEntry) {
    const id = key(name)
    index.set(id, index.has(id) ? null : entry)
  }
  for (const entry of entries) {
    if (typeof entry?.name !== 'string' || !entry.name) throw new Error('目录数据异常 ' + path)
    add(entry.name, entry)
    try {
      const decoded = decodeURIComponent(entry.name)
      if (decoded !== entry.name) add(decoded, entry)
    } catch { /* Invalid percent escapes have no decoded alias. */ }
  }
  return { entries, index }
}

// Directory evidence is shared within a read pass only. Missing ancestors
// may be created by the host, but no observed link or alias may be traversed.
export function inspectFiles(signal: AbortSignal, local?: DesktopReads) {
  const cache = new Map<string, ReturnType<typeof directory>>()
  function list(path: string) {
    const pending = cache.get(path) ?? directory(path, signal, local)
    cache.set(path, pending)
    return pending
  }
  async function inspect(path: string, kind: 'folder' | 'file' | 'absent') {
    const parts = path.slice(1).split('/')
    if (!path.startsWith('/') || !parts.every(safeSegment)) throw new Error('路径无效')
    let parent = ''
    for (const [i, part] of parts.entries()) {
      const { index } = await list(parent || '/')
      const entry = index.get(key(part))
      const last = i === parts.length - 1
      if (entry === undefined && kind === 'absent') return
      if (last && kind === 'absent') throw new Error('路径已占用或存在歧义 ' + path)
      if (!entry || entry.name !== part || entry.isSymlink !== false || entry.isDir !== (!last || kind === 'folder')) {
        throw new Error('无法确认普通文件或目录 ' + part)
      }
      if (last) return entry
      parent += '/' + part
    }
  }
  async function asset(path: string) {
    const entry = await inspect('/data/' + path, 'file')
    await inspect('/data/' + path + '.sya', 'absent')
    const current = await assetStat(path, signal, local)
    if (Math.floor(current.statUpdated / 1000) !== entry?.updated) throw new Error('本地文件元数据不一致')
    return current
  }
  async function vacant(path: string) {
    await inspect('/data/' + path, 'absent')
    await inspect('/data/' + path + '.sya', 'absent')
    if (!await negativeStat(path, signal)) throw new Error('无法排除已有或未下载的目标文件')
  }
  async function enumerate(scope: MigrationScope) {
    const rows: MigrationRow[] = []
    let placed = 0
    function add(path: string) {
      const row = propose(path)
      if (row.target === path) placed++
      else rows.push(row)
    }
    if (typeof scope === 'object') add(scope.path)
    else {
      const pending = ['assets']
      for (const folder of pending) {
        signal.throwIfAborted()
        const dir = '/data/' + folder
        try {
          await inspect(dir, 'folder')
          const { entries, index } = await list(dir)
          for (const entry of entries) {
            const path = folder + '/' + entry.name
            if (entry.isDir === true && scope === 'root' && entry.isSymlink === false) continue
            if (entry.isSymlink !== false || typeof entry.isDir !== 'boolean' || index.get(key(entry.name)) !== entry) {
              rows.push({ path, reason: '链接、路径有歧义或类型未知，未检查内容' })
            } else if (entry.isDir) {
              if (safeName(entry.name)) pending.push(path)
              else rows.push({ path, reason: '目录路径不安全，未检查内容' })
            } else if (!safeSegment(entry.name)) rows.push({ path, reason: '无效文件名' })
            else add(path)
          }
        } catch {
          signal.throwIfAborted()
          rows.push({ path: folder, reason: '无法确认或读取目录，未检查内容' })
        }
      }
    }
    return { rows, placed }
  }
  async function empty(path: string) {
    await inspect(path, 'folder')
    return (await directory(path, signal, local)).entries.length === 0
  }
  return { inspect, list, enumerate, asset, vacant, empty, verify: (a: Identity, b: Identity) => verify(a, b, signal, local) }
}

export type Identity = { path: string; size: number; statUpdated: number; created: number }

export function unchanged(expected: Identity, actual: Identity) {
  if (expected.path !== actual.path || expected.created !== actual.created
    || expected.size !== actual.size || expected.statUpdated !== actual.statUpdated) {
    throw new Error('文件在检查后已变化 ' + expected.path)
  }
}

async function assetStat(path: string, signal: AbortSignal, local?: DesktopReads) {
  const present = await local?.stat(path)
  const stat = present ?? await post('/api/asset/statAsset', { path }, signal)
  if (local && !present) throw new Error('本地文件已变化')
  const downloaded: unknown = stat?.downloaded
  if (!stat || (downloaded !== undefined && downloaded !== true) || !Number.isSafeInteger(stat.size) || stat.size < 0
    || !Number.isSafeInteger(stat.created) || !Number.isSafeInteger(stat.updated)) throw new Error('本地文件不可用或元数据不一致')
  return { path, size: stat.size, statUpdated: stat.updated, created: stat.created, local: true }
}

// Check each file at its own EOF. The caller repeats directory and identity
// checks for the whole group once all streams have finished.
async function verify(source: Identity, copy: Identity, signal: AbortSignal, local?: DesktopReads) {
  if (!await equal(source, copy, local?.open ?? localReader, async file => {
    const current = await assetStat(file.path, signal, local)
    unchanged(file.path === source.path ? source : copy, current)
    return current
  }, signal)) throw new Error('副本与原件内容不符')
}

export const supportedKernel = '3.9.1'
export async function workspace(signal: AbortSignal) {
  const { workspaceDir, siyuanVer } = await post('/api/system/getWorkspaceInfo', {}, signal)
  if (siyuanVer !== supportedKernel) throw new Error('当前仅支持思源 3.9.1 的迁移接口')
  if (typeof workspaceDir !== 'string' || !workspaceDir.trim()) throw new Error('无法确认工作空间')
  return workspaceDir
}

export async function guard(expected: string, signal: AbortSignal) {
  if (await workspace(signal) !== expected) throw new Error('工作空间已变化')
  signal.throwIfAborted()
}

// Never truncate the original manifest. Each checkpoint has a new name, so a
// lost reply or interrupted write leaves earlier recovery instructions intact.
export async function record(expected: string, path: string, data: object, signal: AbortSignal,
  pass: (signal: AbortSignal) => Promise<ReturnType<typeof inspectFiles>>, before?: ReturnType<typeof inspectFiles>) {
  const form = new FormData()
  form.append('path', path)
  form.append('file', new Blob([JSON.stringify(data, null, 2)]), path.split('/').at(-1))
  await (before ?? await pass(signal)).inspect(path, 'absent')
  await guard(expected, signal)
  signal.throwIfAborted()
  const response = await fetch('/api/file/putFile', { method: 'POST', body: form })
  if (!response.ok || (await response.json()).code !== 0) throw new Error('写入恢复记录失败')
  const entry = await (await pass(signal)).inspect(path, 'file')
  if (!entry || !Number.isSafeInteger(entry.updated)) throw new Error('无法确认恢复记录')
  return entry.updated
}
