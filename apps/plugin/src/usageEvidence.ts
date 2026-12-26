import { t } from './usageMessages'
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

export function matches(path: string, row: AssetReference, inventory: ReadonlySet<string>) {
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
      issues.add(t('invalidReference'))
      continue
    }
    const { type, notebook, rootID, blockID, avID, valueID } = row
    if (notebook && !books?.has(notebook)) {
      issues.add(t('unknownNotebook'))
      continue
    }
    if (avID || valueID || type.startsWith('av-')) {
      if (!present(avID) || !present(valueID)) {
        issues.add(t('missingId'))
        continue
      }
      const key = JSON.stringify([avID, valueID])
      const cell: ValueUsage = cells.get(key) ?? { avID, valueID, owners: [] }
      cells.set(key, cell)
      if (!notebook && !rootID) continue
      if (!present(notebook) || !present(rootID)) issues.add(t('unknownEmbedding'))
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
      issues.add(t('unknownDocument'))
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
  if (!books && !canceled && paths.some(requestPath)) common.add(t('notebooksFailed'))
  if (data) {
    if (data.skippedNotebooks !== null && !Array.isArray(data.skippedNotebooks)) common.add(t('unknownSkipped'))
    else for (const id of data.skippedNotebooks ?? []) {
      if (!present(id)) {
        common.add(t('unknownSkipped'))
        continue
      }
      skipped.add(id)
      const book = books?.get(id)
      if (!book?.encrypted) common.add(t('notChecked', { name: book?.name || id }))
    }
    if (data.unavailableAttributeViews != null && !Array.isArray(data.unavailableAttributeViews)) {
      common.add(t('unknownDatabases'))
    } else for (const item of data.unavailableAttributeViews ?? []) {
      if (item && books?.get(item.notebook)?.encrypted) continue
      const id = item?.avID || item?.blockID || item?.rootID
      common.add(present(id) ? t('databaseFailed', { id }) : t('someDatabasesFailed'))
    }
  }

  const items = new Map<string, AssetRelinkItemResult | undefined>()
  if (Array.isArray(data?.items)) {
    for (const item of data.items) {
      if (!present(item?.oldPath)) {
        common.add(t('invalidResults'))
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
    if (canceled) issues.add(t('checkCanceled'))
    else if (!encoded) issues.add(t('ambiguousPath'))
    else if (response?.code !== 0) issues.add(t('checkFailed'))
    else if (!item) issues.add(t('missingResult'))
    else if (item.ok !== true || item.reason) issues.add(t('unverified'))
    else if (item.references !== null && !Array.isArray(item.references)) issues.add(t('invalidList'))
    else if (item.references?.length) collect(result, item.references, books, skipped, issues, inventory)
    result.issues = [...issues]
    result.complete = issues.size === 0
    return result
  })
}
