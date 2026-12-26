import { describe, type Asset, type BlockLocation, type Database, type Group } from './assets'
import type { Availability, Observation, UsageSnapshot } from './usage'
import { date } from './format'

export const scopeNames = { current: '当前文件', selected: '已选文件', all: '全部资源',
  quick: '快速检查缺失', full: '完整检查缺失', combined: '引用与缺失', duplicates: '检查重复文件' }

// Membership follows the last applied check. Actions always use current
// evidence, including the interval before a retired row leaves the list.
export function mixedAssets(files: Asset[], availability: Availability = new Map(), pending = false) {
  const rows = new Map(files.map(file => [file.path, file]))
  for (const [path, finding] of availability) {
    if (finding === 'retired') {
      rows.delete(path)
      if (pending) {
        rows.set(path, describe({ path, unavailable: '未确定' }))
      }
    } else rows.set(path, describe({ path, unavailable: finding.status, observed: finding.time }))
  }
  return rows
}

export function checking(state: UsageSnapshot) {
  return state.status === 'running' || state.status === 'canceling'
}

export function systemFileNotice(file: Pick<Asset, 'path' | 'unavailable'>) {
  if (file.unavailable) return
  if (file.path === 'assets/ocr-texts.json') {
    return '思源用此文件保存图片的 OCR 识别结果。即使引用数为 0，也建议保留。'
  }
  if (file.path === 'assets/android-notification-texts.txt') {
    return '思源用此文件设置 Android 保活通知。删除文件会关闭该通知，建议保留。'
  }
}

export function checkDescription(result?: Observation) {
  if (!result) return '尚未完整查询'
  const count = displayCount(result)
  const text = count === '—' ? '尚无已确认引用' : count + ' 处引用'
  return [result.historical ? '历史记录' : '查询结果', date(result.time), result.complete ? '已查全' : '未查全', text].join(' · ')
}

export function summaryLabel(state: UsageSnapshot) {
  if (state.scope === 'duplicates' && state.duplicates) return duplicateLabel(state.duplicates)
  const total = state.paths.length
  const complete = total > 0 && !state.issues.length && state.paths.every(path => {
    const result = state.latest.get(path)
    return result?.complete && !result.historical
  })
  const report = state.discovery
  const coverage = state.status === 'canceled' ? '已取消' : report
    ? '缺失 ' + report.missing + (report.unresolved.length || state.issues.length ? ' · 有未确定项' : '')
    : complete ? '已查全' : '未查全'
  return [state.scope && scopeNames[state.scope], coverage, state.time && date(state.time), state.memoryOnly && '仅本次'].filter(Boolean).join(' · ')
}

export function duplicateLabel(report: NonNullable<UsageSnapshot['duplicates']>) {
  const status = report.canceled ? '已取消' : report.gaps.length ? '未查全' : '已查全'
  const count = report.groups.reduce((n, group) => n + group.length, 0)
  return '重复 ' + report.groups.length + ' 组 · ' + count + ' 个文件 · ' + status + ' · ' + date(report.time)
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
