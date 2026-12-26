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

export const operations = {
  source: '原件和目标复核', staging: '暂存前路径检查', placement: '放置前路径检查',
  identity: '改写前文件身份复核', destination: '备份前文件与路径复核',
  initial: '首次引用复核', stage: '暂存响应', place: '副本放置响应', metadata: '副本元数据',
  preflight: '改写预检', references: '改写前引用复核', content: '改写前内容比对',
  relink: '改写响应', verified: '改写后引用复核', comparison: '备份前内容比对',
  move: '备份移动响应', backup: '备份路径复核',
}
export const verdicts = {
  pending: '结果未知', ok: '通过', failed: '未通过', mismatch: '内容不符',
  size: '大小不符', changed: '文件有变化，请对照原件与副本', invalid: '响应异常', incomplete: '引用检查不完整或位置不符',
}
export type Operation = keyof typeof operations
export type Checks = Partial<Record<Operation, { time: number; result: keyof typeof verdicts }>>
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
