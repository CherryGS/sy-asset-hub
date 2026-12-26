import { noteTypes, requestPath } from './usageEvidence'
import type { NoteUsage, Observation, ValueUsage } from './usage'

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function labels(values: string[]) {
  if (!Array.isArray(values) || !values.every(text)) throw new Error()
  return values
}

function owner({ notebook, rootID }: ValueUsage['owners'][number]) {
  if (!text(notebook) || !text(rootID)) throw new Error()
  return { notebook, rootID }
}

function note(row: NoteUsage) {
  const { type, blockID } = row
  if (!noteTypes.has(type) || typeof blockID !== 'string') throw new Error()
  return { ...owner(row), type, blockID }
}

function value({ avID, valueID, owners }: ValueUsage) {
  if (!text(avID) || !text(valueID) || !Array.isArray(owners)) throw new Error()
  return { avID, valueID, owners: owners.map(owner) }
}

export function restoreObservations(raw: string | null) {
  const saved = new Map<string, Observation>()
  if (raw === null) return saved
  const rows = JSON.parse(raw)
  if (!Array.isArray(rows)) throw new Error()
  for (const row of rows) {
    const { path, time, complete, notes, values, issues, excluded } = row as Observation
    if (!requestPath(path) || saved.has(path) || !Number.isSafeInteger(time) || time < 1 || time > Date.now()
      || !Array.isArray(notes) || !Array.isArray(values) || complete !== (labels(issues).length === 0)
      || (!complete && !notes.length && !values.length)) throw new Error()
    const finding = row.finding as Observation['finding']
    if (finding && (!Number.isSafeInteger(finding.time) || finding.time < 1 || finding.time > Date.now()
      || !['缺失', '未确定'].includes(finding.status) || (!notes.length && !values.length))) throw new Error()
    saved.set(path, {
      ...(finding ? { finding } : {}),
      path, time, complete, issues, excluded: labels(excluded), historical: true,
      notes: notes.map(note), values: values.map(value),
    })
  }
  return saved
}
