import type { AssetReferencesData } from 'siyuan'
import { safeSegment } from './assets'
import { systemFileNotice } from './observations'
import type { Notebook } from './usage'
import { interpretBatch, requestPath } from './usageEvidence'

export type MigrationRow = {
  path: string
  target?: string
  reason?: string
  size?: number
  created?: number
  statUpdated?: number
  count?: number
  locations?: string
}

export type Eligible = Required<Omit<MigrationRow, 'reason'>> & { reason?: never }

export function eligible(row: MigrationRow): row is Eligible {
  return !row.reason && !!row.target && row.size != null && row.created != null && row.statUpdated != null
    && row.count != null && !!row.locations
}

export function defaults(rows: MigrationRow[]) {
  return new Set(rows.filter(row => eligible(row) && row.count > 0).map(row => row.path))
}

export function selection(rows: MigrationRow[], selected: ReadonlySet<string>) {
  const files = rows.filter(eligible).filter(row => selected.has(row.path))
  return { files, size: files.reduce((sum, row) => sum + row.size, 0) }
}

export type MigrationScope = 'root' | 'recursive' | { path: string }

export const pathKey = (name: string) => name.normalize().toUpperCase().replace(/[ .]+$/, '')

export function safeName(name: string) {
  return safeSegment(name) && !name.startsWith('.') && name === name.trim() && !/[?#%"<>*|]|\p{Cc}|\.$/u.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)
}

export function propose(path: string): MigrationRow {
  const parts = path.split('/')
  const name = parts.at(-1)!
  if (systemFileNotice({ path }) || name.startsWith('.') || /\.sya$/i.test(name)) return { path, reason: '内部文件或标注文件' }
  if (!requestPath(path) || !parts.every(safeName)) return { path, reason: '路径不安全或编码有歧义' }
  const match = /(?:^|-)(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)-[a-z0-9]{7}(?:\.[^.]+)?$/.exec(name)
  if (!match) return { path, reason: '没有有效的思源 ID' }
  const [, year, month, day, hour, minute, second] = match.map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (!year || !days[month] || !day || day > days[month] || hour > 23 || minute > 59 || second > 59) {
    return { path, reason: '思源 ID 日期或时间无效' }
  }
  return { path, target: 'assets/' + match.slice(1, 3).join('/') + '/' + name }
}

type Evidence = { count?: number; locations?: string; reason?: string }

export function evidence(paths: string[], data: AssetReferencesData, books: Map<string, Notebook>,
  mappings?: Map<string, string>) {
  const items = new Map(data.items?.map(item => [item.oldPath, item]))
  const observations = interpretBatch(paths, { code: 0, data }, books, Date.now())
  const result = new Map<string, Evidence>()
  for (const observation of observations) {
    const { path, notes, values } = observation
    const item = items.get(requestPath(path)!)
    const entry: Evidence = {}
    result.set(path, entry)
    if (!observation.complete || !item) entry.reason = observation.issues.join('、') || '引用检查不完整'
    else if (mappings && item.newPath !== mappings.get(path)) entry.reason = '改写目标不匹配'
    else if (item.references?.some(ref => ['ocr', 'annotation', 'annotation-file'].includes(ref.type))) {
      entry.reason = '含 OCR 或标注数据，暂不支持迁移'
    } else if (item.references?.some(ref => books.get(ref.notebook)?.encrypted)) {
      entry.reason = '无法确认加密笔记本中的引用'
    } else {
      // Keep occurrences (including repeated links) and their qualifiers. Count
      // a database value once even when the host returns multiple embeddings.
      entry.count = notes.length + values.length
      entry.locations = JSON.stringify((item.references ?? []).map(ref => JSON.stringify([
        ref.type, ref.notebook, ref.rootID, ref.blockID, ref.avID, ref.valueID, ref.reference.match(/[?#].*$/s)?.[0],
      ])).sort())
    }
  }
  return result
}
