import type { AssetRelinkItemResult, AssetReference, AssetReferencesData } from 'siyuan'
import { resolveHint, safeSegment } from './assets'
import type { Notebook, Observation, ValueUsage } from './usage'

export const noteTypes = new Set(['link', 'html', 'attribute', 'annotation', 'title-image'])

function managed(path: string) {
  return typeof path === 'string' && path.startsWith('assets/') && path.split('/').every(safeSegment)
}

export function requestPath(path: string) {
  if (!managed(path) || /[?#]|%[\da-f]{2}/i.test(path) || path.trim() !== path) return
  try {
    return path.split('/').map(encodeURIComponent).join('/')
  } catch {
    return
  }
}

function matches(path: string, row: AssetReference, inventory: ReadonlySet<string>) {
  if (row.oldPath !== path || row.relinkable !== true || row.reason || typeof row.reference !== 'string') return false
  const raw = row.reference.split('#', 1)[0]
  const query = raw.indexOf('?')
  if (query !== -1) {
    const params = new URLSearchParams(raw.slice(query + 1).replaceAll('&amp;', '&'))
    for (const key of params.keys()) if (key.toLowerCase() === 'box') return false
  }
  const parts = raw.split('?', 1)[0].replace(/^\//, '').split('/')
  if (row.type === 'annotation' && parts.length === path.split('/').length + 1) parts.pop()
  return resolveHint(parts.join('/'), inventory) === path
}

function present(id: unknown): id is string {
  return typeof id === 'string' && !!id.trim()
}

function collect(result: Observation, rows: AssetReference[], books: Map<string, Notebook> | undefined,
  skipped: Set<string>, issues: Set<string>, inventory: ReadonlySet<string>) {
  const cells = new Map<string, ValueUsage>()
  const embeddings = new Set<string>()
  for (const row of rows) {
    if (row?.type === 'ocr' || row?.type === 'annotation-file') continue
    if (row?.notebook && (books?.get(row.notebook)?.encrypted || skipped.has(row.notebook))) continue
    if (!row || !matches(result.path, row, inventory)
      || !(noteTypes.has(row.type) || row.type === 'av-asset' || row.type === 'av-url')) {
      issues.add('部分引用的类型或目标无法确认')
      continue
    }
    const { type, notebook, rootID, blockID, avID, valueID } = row
    if (notebook && !books?.has(notebook)) {
      issues.add('引用所属笔记本无法确认')
      continue
    }
    if (avID || valueID || type.startsWith('av-')) {
      if (!present(avID) || !present(valueID)) {
        issues.add('数据库或字段值标识缺失')
        continue
      }
      const key = JSON.stringify([avID, valueID])
      const cell: ValueUsage = cells.get(key) ?? { avID, valueID, owners: [] }
      cells.set(key, cell)
      if (!notebook && !rootID) continue
      if (!present(notebook) || !present(rootID)) issues.add('数据库所在文档无法确认')
      else {
        const embedding = JSON.stringify([avID, valueID, notebook, rootID])
        if (embeddings.has(embedding)) continue
        embeddings.add(embedding)
        // The kernel can return a row block ID instead of an embedding block ID.
        cell.owners.push({ notebook, rootID })
      }
    } else if (present(notebook) && present(rootID) && (blockID === '' || present(blockID))) {
      result.notes.push({ type, notebook, rootID, blockID })
    } else {
      issues.add('引用所在文档无法确认')
    }
  }
  result.values = [...cells.values()]
}

export function interpretBatch(paths: readonly string[], batch: unknown, books: Map<string, Notebook> | undefined,
  time: number, canceled = false, inventory: ReadonlySet<string> = new Set(paths)): Observation[] {
  const response = batch as { code?: number; data?: AssetReferencesData } | null
  const data = response?.data
  const common = new Set<string>()
  const excluded = new Set<string>()
  const skipped = new Set<string>()
  for (const book of books?.values() ?? []) if (book.encrypted) excluded.add(book.name || book.id)
  if (!books && !canceled && paths.some(requestPath)) common.add('无法读取笔记本列表，请检查权限后重试')
  if (data) {
    if (data.skippedNotebooks !== null && !Array.isArray(data.skippedNotebooks)) common.add('跳过的笔记本无法确认')
    else for (const id of data.skippedNotebooks ?? []) {
      if (!present(id)) {
        common.add('跳过的笔记本无法确认')
        continue
      }
      skipped.add(id)
      const book = books?.get(id)
      if (!book?.encrypted) common.add('未检查笔记本 ' + (book?.name || id))
    }
    if (data.unavailableAttributeViews != null && !Array.isArray(data.unavailableAttributeViews)) {
      common.add('无法确认数据库可用性')
    } else for (const item of data.unavailableAttributeViews ?? []) {
      if (item && books?.get(item.notebook)?.encrypted) continue
      const id = item?.avID || item?.blockID || item?.rootID
      common.add(present(id) ? '无法读取数据库 ' + id : '部分数据库无法读取')
    }
  }

  const items = new Map<string, AssetRelinkItemResult | undefined>()
  if (Array.isArray(data?.items)) {
    for (const item of data.items) {
      if (!present(item?.oldPath)) {
        common.add('部分文件的查询结果格式异常')
        continue
      }
      items.set(item.oldPath, items.has(item.oldPath) ? undefined : item)
    }
  }
  return paths.map(path => {
    const issues = new Set(common)
    const result: Observation = {
      path, time, historical: false, complete: false, issues: [], excluded: [...excluded], notes: [], values: [],
    }
    const encoded = requestPath(path)
    const item = encoded && items.get(encoded)
    if (canceled) issues.add('查询已取消')
    else if (!encoded) issues.add('文件路径存在歧义，无法确认目标')
    else if (response?.code !== 0) issues.add('思源未完成查询，请检查版本、权限和只读状态后重试')
    else if (!item) issues.add('文件的查询结果缺失或重复，请重试')
    else if (item.ok !== true || item.reason) issues.add('思源未能确认文件路径或完成检查，请核对重名资源后重试')
    else if (item.references !== null && !Array.isArray(item.references)) issues.add('引用列表格式异常')
    else if (item.references?.length) collect(result, item.references, books, skipped, issues, inventory)
    result.issues = [...issues]
    result.complete = issues.size === 0
    return result
  })
}
