import type { Asset } from './assets'
import type { Observation } from './usage'

export const statuses = ['有引用', '无引用', '未确定'] as const
export const sources = ['正文', '题头图', '数据库'] as const
type Source = typeof sources[number]

export type UsageFilters = {
  status: typeof statuses[number] | ''
  sources: ReadonlySet<Source>
  notebook: string
}

export const noUsageFilters: UsageFilters = { status: '', sources: new Set(), notebook: '' }

export function hasUsageFilters(filters: UsageFilters) {
  return !!(filters.status || filters.sources.size || filters.notebook)
}

export function outdatedZero(file: Asset, checked: Observation | undefined, indexedAt: number) {
  return !!checked?.complete && !checked.notes.length && !checked.values.length && indexedAt > checked.time
    && matchesUsage(file, checked, indexedAt, { ...noUsageFilters, status: '有引用' })
}

// Only inspect the original catalog here. Associations synthesized for document
// grouping do not identify a direct link, and a database can have no embedding.
export function matchesUsage(file: Asset, checked: Observation | undefined, indexedAt: number, filters: UsageFilters) {
  const { notebook, sources, status } = filters
  const positive = !status || status === '有引用'
  function matches(source: Source, box?: string) {
    return (!notebook || box === notebook) && (!sources.size || sources.has(source))
  }

  if (checked) {
    for (const note of checked.notes) {
      if (matches(note.type === 'title-image' ? '题头图' : '正文', note.notebook)) return positive
    }
    for (const cell of checked.values) {
      if (matches('数据库') || cell.owners.some(owner => matches('数据库', owner.notebook))) return positive
    }
  }

  // A newer index hit can supersede a dated zero. An empty index never
  // supersedes a confirmed match or establishes absence.
  if (!checked || indexedAt > checked.time) {
    for (const hints of file.documents.values()) {
      for (const hint of hints) {
        if ('database' in hint || !hint.blockType || hint.blockType === 'av' || hint.block_id === hint.root_id) continue
        if (matches('正文', hint.box)) return positive
      }
    }
    for (const db of file.databases) {
      if (matches('数据库') || db.embeddings.some(doc => matches('数据库', doc.box))) return positive
    }
  }
  if (sources.size || notebook) return false
  return !status || status === (checked?.complete && !file.unavailable ? '无引用' : '未确定')
}
