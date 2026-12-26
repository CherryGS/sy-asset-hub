import { t } from './browserMessages'
import { desktopReads, type DesktopReads } from './desktopReads'
import type { Entry } from './desktopFiles'
import type { APIPOSTRoutes } from 'siyuan'
import type { Notebook } from './usage'
import { safeSegment, type FileInfo, type Hint, type Asset, type Database, type BlockLocation } from './assets'

type Route = '/api/asset/getMissingAssets' | '/api/file/readDir' | '/api/asset/statAsset' | '/api/query/sql' | '/api/av/getAttributeView'
  | '/api/asset/findAssetReferences' | '/api/file/workspaceCopyFiles' | '/api/file/renameFile'
  | '/api/asset/resolveAssetPath' | '/api/system/getWorkspaceInfo'
  | '/api/notebook/openNotebook' | '/api/block/getBlockInfo' | '/api/notebook/lsNotebooks'

export async function post<P extends Route>(route: P, data: APIPOSTRoutes[P]['request'], signal: AbortSignal) {
  const res = await fetch(route, {
    method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' }, signal,
  })
  if (!res.ok) throw new Error(res.statusText)
  const result = await res.json() as APIPOSTRoutes[P]['response']
  if (result.code !== 0) throw new Error(result.msg)
  return result.data as Extract<APIPOSTRoutes[P]['response'], { code: 0 }>['data']
}

export function openNotebook(notebook: string, signal: AbortSignal) {
  return post('/api/notebook/openNotebook', { notebook }, signal)
}

export async function readNotebooks(signal: AbortSignal) {
  const data = await post('/api/notebook/lsNotebooks', {}, signal)
  if (!Array.isArray(data?.notebooks)) throw new Error()
  const books = new Map<string, Notebook>()
  for (const book of data.notebooks) {
    if (!book) throw new Error()
    const { id, name, closed, encrypted } = book
    if (!id || typeof id !== 'string' || typeof name !== 'string' || books.has(id)
      || typeof closed !== 'boolean' || typeof encrypted !== 'boolean') throw new Error()
    books.set(id, { id, name, closed, encrypted })
  }
  return books
}

export async function locateBlock(id: string, notebook: string, signal: AbortSignal) {
  const block = await post('/api/block/getBlockInfo', { id, notebook }, signal)
  return block?.box === notebook
}

// A slow listing must not undo a more recent targeted import or check.
let generation = 0
export const beginRead = () => ++generation
const versions = new WeakMap<FileInfo, number>()
export function observedFile(file: FileInfo, order: number) {
  versions.set(file, order)
  return file
}
export const readOrder = (file: FileInfo) => versions.get(file) ?? 0

export async function inventory(signal: AbortSignal, progress?: (files: FileInfo[]) => void, preferred?: string,
  directories?: Map<string, number>, gaps?: string[], binding = desktopReads(signal)) {
  const local = await binding
  function directory(path: string): Promise<Entry[]> {
    return local ? local.directory(path) : post('/api/file/readDir', { path }, signal)
  }
  const files: FileInfo[] = []
  let nextUpdate = 0
  let reported = 0
  let partial = false
  if (gaps) {
    signal.throwIfAborted()
    const data = await directory('/data')
    const roots = data.filter(entry => entry?.name === 'assets')
    if (roots.length !== 1 || roots[0].isDir !== true || roots[0].isSymlink !== false) {
      gaps.push(t('unsafeAssets'))
      return { files, partial: true }
    }
  }
  async function read(folder: string) {
    signal.throwIfAborted()
    try {
      const order = beginRead()
      const entries = await directory('/data/' + folder)
      if (!Array.isArray(entries)) throw new Error(t('invalidDirectory'))
      directories?.set(folder, order)
      if (directories && entries.some(entry => entry?.isSymlink !== false || typeof entry.isDir !== 'boolean')) partial = true
      return { entries, order }
    } catch (error) {
      if (signal.aborted || folder === 'assets') throw error
      gaps?.push(t('folderFailed') + ' · ' + folder)
      partial = true
      return { entries: [], order: 0 }
    }
  }
  // Follow the preferred branch only through verified directory entries. This
  // lets recent imports appear before large unrelated archives fill the queue.
  const queue: string[] = []
  let priority: string | undefined = 'assets'
  for (let start = 0; priority || start < queue.length;) {
    const batch: string[] = priority ? [priority] : queue.slice(start, start + 4)
    if (!priority) start += batch.length
    priority = undefined
    const listings = await Promise.all(batch.map(read))
    signal.throwIfAborted()
    for (const [index, folder] of batch.entries()) {
      const { entries, order } = listings[index]
      const names = new Set<string>()
      const ambiguous = new Set<string>()
      if (gaps) for (const entry of entries) {
        if (names.has(entry?.name)) ambiguous.add(entry.name)
        names.add(entry?.name)
      }
      for (const entry of entries) {
        if (!entry || entry.isSymlink || typeof entry.name !== 'string' || !safeSegment(entry.name)
          || (gaps && (entry.isSymlink !== false || typeof entry.isDir !== 'boolean' || ambiguous.has(entry.name)))) {
          gaps?.push(t('skipPath') + ' · ' + folder + '/' + (entry?.name ?? ''))
          partial = true
          continue
        }
        const path = folder + '/' + entry.name
        if (!entry.isDir) {
          const file: FileInfo = { path, updated: entry.updated ? entry.updated * 1000 : undefined }
          // Reuse fresh directory stats for the size queue. Duplicate checks
          // take a separate measurement after traversal.
          if (local && !gaps && entry.metadata) {
            Object.assign(file, { size: entry.metadata.size, statUpdated: entry.metadata.updated, local: true })
          }
          files.push(observedFile(file, order))
        } else if (preferred === path || preferred?.startsWith(path + '/')) priority = path
        else queue.push(path)
      }
    }
    if (progress && (priority || start < queue.length) && files.length > reported &&
        (Date.now() >= nextUpdate || batch[0] === preferred)) {
      progress(files.slice())
      reported = files.length
      nextUpdate = Date.now() + 1500
    }
  }
  await local?.revalidate()
  return { files, partial }
}

async function queryPages<T>(query: string, signal: AbortSignal) {
  const items: T[] = []
  const page = 64
  try {
    for (;;) {
      signal.throwIfAborted()
      const stmt = `${query} LIMIT ${page} OFFSET ${items.length}`
      const rows = await post('/api/query/sql', { stmt }, signal) as unknown as T[] | null
      if (rows === null) break
      if (!Array.isArray(rows)) throw new Error(t('invalidSql'))
      items.push(...rows)
      if (rows.length < page) break
    }
    return { items, partial: false }
  } catch (error) {
    if (signal.aborted) throw error
    return { items, partial: true }
  }
}

export function indexedLocations(signal: AbortSignal) {
  return queryPages<Hint>(`SELECT a.path, a.block_id, a.root_id, a.box, d.content AS title,
      d.hpath, b.type AS blockType, substr(b.content, 1, 96) AS excerpt FROM assets AS a
      LEFT JOIN blocks AS d ON d.id = a.root_id
      LEFT JOIN blocks AS b ON b.id = a.block_id
      WHERE a.path LIKE 'assets/%' ORDER BY a.id`, signal)
}

async function readDatabase(database: Database, signal: AbortSignal) {
  const { av } = await post('/api/av/getAttributeView', { id: database.id }, signal)
  if (av?.id !== database.id || !Array.isArray(av.keyValues)) {
    return false
  }
  let partial = false
  if (typeof av.name === 'string' && av.name) database.name = av.name
  for (const column of av.keyValues) {
    if (!column?.key?.id || !column.key.type) {
      partial = true
      continue
    }
    const { key, values } = column
    if (key.type !== 'mAsset') continue
    for (const [index, cell] of (values ?? []).entries()) {
      if (!cell || (cell.type && cell.type !== 'mAsset')) {
        partial = true
        continue
      }
      const paths: string[] = []
      for (const asset of cell.mAsset ?? []) {
        if (typeof asset?.content !== 'string') partial = true
        else if (asset.content.startsWith('assets/')) paths.push(asset.content)
      }
      if (paths.length) database.values.push({
        id: key.id + '/' + (cell.id || cell.blockID || '#' + index),
        field: typeof key.name === 'string' && key.name || key.id, paths,
      })
    }
  }
  return !partial
}

export async function indexedDatabases(signal: AbortSignal) {
  const blocks = await queryPages<BlockLocation & { markdown: string }>(
    `SELECT b.id AS block_id, b.root_id, b.box, b.markdown, d.content AS title, d.hpath
      FROM blocks AS b LEFT JOIN blocks AS d ON d.id = b.root_id
      WHERE b.type = 'av' ORDER BY b.id`, signal)
  let partial = blocks.partial
  const databases = new Map<string, Database>()
  for (const { markdown, ...block } of blocks.items) {
    const id = /\sdata-av-id\s*=\s*(["'])(\d{14}-[a-z0-9]{7})\1/.exec(markdown)?.[2]
    if (!id || !block.block_id || !block.root_id) {
      partial = true
      continue
    }
    const database: Database = databases.get(id) ?? { id, name: id, embeddings: [], values: [] }
    database.embeddings.push(block)
    databases.set(id, database)
  }
  const queue = databases.values()
  async function worker() {
    while (!signal.aborted) {
      const database = queue.next().value
      if (!database) return
      try {
        if (!await readDatabase(database, signal)) partial = true
      } catch (error) {
        if (signal.aborted) throw error
        partial = true
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  signal.throwIfAborted()
  return { items: [...databases.values()], partial }
}

// statAsset interprets asset references. Avoid spellings that may address another file.
export async function metadata(file: FileInfo, signal: AbortSignal, local?: DesktopReads): Promise<FileInfo> {
  if (/[?#%]/.test(file.path)) return file
  const present = await local?.stat(file.path)
  const stat = present ?? await post('/api/asset/statAsset', { path: file.path }, signal)
  if (local && !present && stat?.downloaded !== false) throw new Error(t('localChanged'))
  if (!stat || !Number.isSafeInteger(stat.size) || stat.size < 0) return file
  return { ...file, size: stat.size, updated: file.updated || stat.updated, statUpdated: stat.updated, local: stat.downloaded !== false }
}

export const raster = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif']

export function canPreview(file: Asset) {
  return !file.unavailable && file.local && raster.includes(file.ext) && !!file.size && file.size <= 5 * 1024 * 1024
}

export async function imageBlob(path: string, size: number, ext: string, signal: AbortSignal) {
  const content = await localBytes(path, size, signal)
  return new Blob([content], { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) })
}

export async function localReader(path: string, size: number, signal: AbortSignal) {
  // Read exactly the enumerated workspace file. The /assets route may fetch cloud data.
  if (!path.startsWith('assets/') || !path.split('/').every(safeSegment) ||
    !Number.isSafeInteger(size) || size < 0) throw new Error()
  signal.throwIfAborted()
  const response = await fetch('/api/file/getFile', {
    method: 'POST', body: JSON.stringify({ path: '/data/' + path }),
    headers: { 'Content-Type': 'application/json' }, signal,
  })
  // Fetch decodes gzip but keeps the compressed Content-Length. The readers
  // check the actual decoded bytes against the size reported by statAsset.
  const length = response.headers.has('content-encoding') ? null : response.headers.get('content-length')
  // Missing paths can return a JSON error with HTTP 202, even for a byte request.
  if (signal.aborted || response.status !== 200 || !response.body || response.redirected ||
    response.headers.has('content-range') || (length != null && (!/^\d+$/.test(length) || Number(length) !== size))) {
    await response.body?.cancel()
    throw new Error()
  }
  return response.body.getReader()
}

export async function localBytes(path: string, size: number, signal: AbortSignal, limit = size) {
  if (!size || !Number.isSafeInteger(limit) || limit <= 0) throw new Error()
  const reader = await localReader(path, size, signal)
  const content = new Uint8Array(Math.min(size, limit))
  let offset = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (offset + value.length > size) {
      await reader.cancel()
      throw new Error()
    }
    if (limit < size && offset + value.length >= limit) {
      content.set(value.subarray(0, limit - offset), offset)
      await reader.cancel()
      return content
    }
    content.set(value, offset)
    offset += value.length
  }
  if (offset !== size) throw new Error()
  return content
}
