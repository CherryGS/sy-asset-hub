import { pathKey, propose } from './migrationRules'

export type Batch = { workspace: string; id: string }
export const backupRoot = '/asset-hub-backups'
export const batchID = /^[a-f0-9]{32}$/
export function batchPath({ id }: Batch) {
  if (!batchID.test(id)) throw new Error()
  return backupRoot + '/' + id
}
export const hostRoot = (path: string) => path.replaceAll('\\', '/').replace(/\/$/, '')
export const location = (batch: Batch) => hostRoot(batch.workspace) + batchPath(batch)

export const operations = [
  'source', 'staging', 'placement', 'identity', 'destination', 'initial', 'stage', 'place', 'metadata',
  'preflight', 'references', 'content', 'relink', 'verified', 'comparison', 'move', 'backup',
] as const
export const verdicts = ['pending', 'ok', 'failed', 'mismatch', 'size', 'changed', 'invalid', 'incomplete'] as const
export type Operation = typeof operations[number]
export type Verdict = typeof verdicts[number]

// Early copies records used this fixed token instead of a structured placement check.
export function legacyPlacement(item: Fields) {
  return !fields(item.checks) && item.reason === '已放置副本，尚未改写'
}
export type Checks = Partial<Record<Operation, { time: number; result: Verdict }>>
export type Checkpoint = { file: string; data?: unknown }
export type Snapshot = { events: Checkpoint[]; warnings: string[] }
export type Fields = Record<string, unknown>
export function fields(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
export function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
export function timestamp(value: unknown): value is number {
  return number(value) && value < 8640000000000000
}

export function parseManifest(batch: Batch, data: unknown) {
  const base = batchPath(batch)
  if (!fields(data) || typeof data.workspace !== 'string' || hostRoot(data.workspace) !== hostRoot(batch.workspace)
    || !Array.isArray(data.mappings) || !data.mappings.length) throw new Error()
  const sources = new Set<string>()
  const targets = new Set<string>()
  let daily = false
  const mappings = data.mappings.map(item => {
    if (!fields(item)) throw new Error()
    const { source, target, stage, backup, count, size } = item
    if (typeof source !== 'string' || !source.startsWith('/data/assets/') || source.length > 4096
      || typeof target !== 'string' || typeof backup !== 'string') throw new Error()
    const path = source.slice(6)
    const name = path.split('/').at(-1)!
    const monthly = propose(path).target
    const day = /(?:^|-)\d{6}(\d\d)\d{6}-[a-z0-9]{7}(?:\.[^.]+)?$/.exec(name)?.[1]
    if (!monthly || source === target || sources.has(pathKey(source)) || targets.has(pathKey(target))
      || stage !== base + '/stage/' + name || !backup.startsWith(base + '/originals/')
      || !backup.endsWith('/' + name) || !/^(?:\d{4}\/)?$/.test(backup.slice((base + '/originals/').length, -name.length))) throw new Error()
    if (target !== '/data/' + monthly) {
      if (!day || target !== '/data/' + monthly.slice(0, -name.length) + day + '/' + name) throw new Error()
      daily = true
    }
    sources.add(pathKey(source))
    targets.add(pathKey(target))
    return { path, source, target, stage, backup, count: number(count) ? count : undefined, size: number(size) ? size : undefined }
  })
  const bytes = mappings.reduce((total, row) => total + (row.size ?? NaN), 0)
  return { ...batch, mappings, daily, bytes: number(bytes) ? bytes : undefined,
    time: timestamp(data.time) ? data.time : undefined, environment: fields(data.environment) ? data.environment : {} }
}

export type Manifest = ReturnType<typeof parseManifest>
