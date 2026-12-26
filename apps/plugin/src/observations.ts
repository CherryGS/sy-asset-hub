import type { Asset, BlockLocation, Database, Group } from './assets'
import type { Observation, UsageSnapshot } from './usage'
import { date } from './format'

export const scopeNames = { current: '当前文件', selected: '已选文件', all: '全部资源' }

export function checking(state: UsageSnapshot) {
  return state.status === 'running' || state.status === 'canceling'
}

export function checkDescription(result?: Observation) {
  if (!result) return '尚未完整查询'
  const count = displayCount(result)
  const text = count === '—' ? '尚无已确认引用' : count + ' 处引用'
  return [result.historical ? '历史记录' : '查询结果', date(result.time), result.complete ? '已查全' : '未查全', text].join(' · ')
}

export function summaryLabel(state: UsageSnapshot) {
  const total = state.paths.length
  const complete = total > 0 && !state.issues.length && state.paths.every(path => {
    const result = state.latest.get(path)
    return result?.complete && !result.historical
  })
  const coverage = state.status === 'canceled' ? '已取消' : complete ? '已查全' : '未查全'
  return [state.scope && scopeNames[state.scope], coverage, state.time && date(state.time), state.memoryOnly && '仅本次'].filter(Boolean).join(' · ')
}

export function knownCount(result?: Observation) {
  if (!result) return
  const count = result.notes.length + result.values.length
  return count || result.complete ? count : undefined
}

export function displayCount(result?: Observation) {
  const count = knownCount(result)
  if (count == null) return '—'
  return (result?.complete ? '' : '≥') + count
}

export function listChanged(before: Group[], after: Group[]): boolean {
  if (before.length !== after.length) return true
  return before.some((group, index) => {
    const next = after[index]
    return next.key !== group.key || next.files.length !== group.files.length ||
      group.files.some((file, i) => file.path !== next.files[i].path) ||
      listChanged(group.children ?? [], next.children ?? [])
  })
}

export function documentIndex(assets: Asset[], databases?: Database[]) {
  const documents = new Map<string, BlockLocation>()
  for (const asset of assets) {
    for (const [id, hints] of asset.documents) documents.set(id, hints[0])
  }
  for (const database of databases ?? []) {
    for (const doc of database.embeddings) documents.set(doc.root_id, doc)
  }
  return documents
}

// This projection is only for membership, grouping and search. Keep quick hints
// separate so dated observations never masquerade as current index entries.
export function forBrowsing(assets: Asset[], observations: ReadonlyMap<string, Observation>,
  documents: ReadonlyMap<string, BlockLocation>) {
  if (!observations.size) return assets
  return assets.map(file => {
    const checked = observations.get(file.path)
    if (!checked || (!checked.notes.length && !checked.values.length)) return file
    let associations = file.documents
    function add({ rootID, notebook }: { rootID: string; notebook: string }) {
      if (!rootID || associations.has(rootID)) return
      if (associations === file.documents) associations = new Map(file.documents)
      const doc = documents.get(rootID)
      associations.set(rootID, [{
        root_id: rootID, block_id: rootID, box: notebook, title: doc?.title || rootID,
        hpath: doc?.hpath || '', path: file.path, excerpt: '',
      }])
    }
    checked.notes.forEach(add)
    for (const value of checked.values) value.owners.forEach(add)
    return associations === file.documents ? file : { ...file, documents: associations }
  })
}
