import { expect, it } from 'vitest'
import { batchPath, parseManifest } from './migrationEvidence'
import { renderReport } from './migrationReport'

const batch = { workspace: 'E:/my notes', id: 'a'.repeat(32) }
const base = batchPath(batch)
const filename = 'one `![click](link)` \u202e-20240229235959-abc1234.txt'
const path = 'assets/old/' + filename
const mapping = {
  source: '/data/' + path, target: '/data/assets/2024/02/' + filename,
  stage: base + '/stage/' + filename, backup: base + '/originals/0001/' + filename,
  size: 5, count: 0,
}
const data = { workspace: batch.workspace, time: 1, mappings: [mapping] }
const plan = parseManifest(batch, data)
function report(...records: unknown[]) {
  const events = records.map((data, i) => ({ file: 'progress/0000000' + (i + 1) + '.json', data }))
  return renderReport(plan, { events, warnings: [] }, true)
}

it('treats paths as untrusted literals and excludes arbitrary record data', () => {
  const result = report({
    phase: 'end', time: 10, rows: [{ path, reason: 'secret', status: 'failed' }],
    issue: 'secret', historyPath: 'https://secret', payload: { content: 'secret' },
  })
  expect(result.text).not.toContain('secret')
  expect(result.text).toContain('E:/my notes/data/assets/old/one ')
  expect(result.text).not.toContain('`![click]')
  expect(result.text).not.toContain('\u202e')
  expect(result.text).toContain('直接引用 0')
})

it('distinguishes a terminal failure from success with missing evidence', () => {
  const end = { phase: 'end', time: 10, rows: [{ path, status: 'failed' }] }
  expect(report(end).complete).toBe(true)
  expect(report(undefined, end).complete).toBe(false)
  const incomplete = report({ ...end, rows: [{ path, status: 'done' }] })
  expect(incomplete.complete).toBe(false)
  expect(incomplete.text).toContain('完成状态缺少')
})

it('preserves planned and grouped directory evidence without using raw warnings', () => {
  const folder = { source: '/data/assets/old', backup: base + '/empty-folders/00000001' }
  const planned = { phase: 'before-folder', time: 2, ...folder }
  expect(report(planned).text).toContain('准备移动，结果未知')
  const result = report(planned, { phase: 'folder-result', time: 3,
    folders: [{ ...folder, status: 'restored', warning: 'secret' }] })
  expect(result.text).toContain('已恢复')
  expect(result.text).toContain(batch.workspace + folder.backup)
  expect(result.text).not.toContain('secret')
})

it.each(['../file', '/data/assets/../file', '/data/assets/old/%2ffile'])('rejects unsafe source %s', source => {
  expect(() => parseManifest(batch, { ...data, mappings: [{ ...mapping, source }] })).toThrow()
})
