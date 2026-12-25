import { expect, it } from 'vitest'
import { catalog, groups, type Hint, type Asset } from './assets'
import { listChanged } from './observations'
import type { Observation } from './usage'
import { matchesUsage, noUsageFilters, outdatedZero, type UsageFilters } from './usageFilters'

const path = 'assets/name with spaces.png'
const book = { notebook: 'A', rootID: 'first' }
const hint: Hint = { path, block_id: 'p', root_id: book.rootID, box: book.notebook, blockType: 'p', title: '', hpath: '', excerpt: '' }
const empty = catalog([{ path }], [])[0]
const indexed = catalog([{ path }], [hint])[0]
const db = { id: 'av', name: 'Photos', values: [{ id: 'column/value', paths: [path], field: 'cover' }], embeddings: [] }
const zero: Observation = { path, historical: true, complete: true, time: 10, notes: [], values: [], issues: [], excluded: [] }
const partial = { ...zero, historical: false, complete: false, issues: ['canceled'] }
const checked = { ...partial, notes: [{ ...book, blockID: 'p', type: 'link' }],
  values: [{ avID: 'av', valueID: 'value', owners: [{ notebook: 'B', rootID: 'other' }] }] }
function match(asset: Asset, check?: Observation, filter: Partial<UsageFilters> = {}, indexedAt = 1) {
  return matchesUsage(asset, check, indexedAt, { ...noUsageFilters, ...filter })
}

it('requires complete negative coverage and preserves incomplete hits', () => {
  for (const check of [undefined, partial]) {
    expect(match(empty, check, { status: '未确定' })).toBe(true)
    expect(match(empty, check, { status: '无引用' })).toBe(false)
  }
  expect(match(empty, zero, { status: '无引用' })).toBe(true)
  expect(match(empty, checked, { status: '有引用' })).toBe(true)
  expect(match(empty, checked, { status: '未确定' })).toBe(false)
})

it('does not synthesize a cross-notebook hit and allows multiple sources', () => {
  expect(match(empty, checked, { sources: new Set(['数据库']), notebook: 'A' })).toBe(false)
  expect(match(empty, checked, { sources: new Set(['正文']), notebook: 'B' })).toBe(false)
  expect(match(empty, checked, { sources: new Set(['正文', '数据库']), notebook: 'B' })).toBe(true)
  const cover = { ...zero, notes: [{ ...book, type: 'title-image', blockID: '' }] }
  expect(match(empty, cover, { sources: new Set(['题头图']), notebook: 'A' })).toBe(true)
  expect(match(empty, cover, { sources: new Set(['正文']) })).toBe(false)
})

it('keeps database references without an embedding and never counts an embedding as body text', () => {
  const dbOnly = catalog([{ path }], [], [db])[0]
  expect(match(dbOnly, undefined, { status: '有引用' })).toBe(true)
  expect(match(dbOnly, undefined, { notebook: 'A' })).toBe(false)
  expect(match(empty, { ...zero, values: [{ ...checked.values[0], owners: [] }] }, { sources: new Set(['数据库']) })).toBe(true)
  const embedded = catalog([{ path }], [], [{ ...db, embeddings: [hint] }])[0]
  expect(match(embedded, undefined, { sources: new Set(['正文']) })).toBe(false)
  expect(match(embedded, undefined, { sources: new Set(['数据库']), notebook: 'A' })).toBe(true)
})

it('distinguishes fresh index hits from older hints, untyped associations and document roots', () => {
  expect(match(indexed, undefined, { sources: new Set(['正文']) })).toBe(true)
  expect(match(indexed, zero, { status: '无引用' }, 5)).toBe(true)
  expect(match(indexed, zero, { status: '无引用' }, 20)).toBe(false)
  expect(match(indexed, zero, { status: '有引用' }, 20)).toBe(true)
  expect(outdatedZero(indexed, zero, 20)).toBe(true)
  expect(outdatedZero(indexed, zero, 5)).toBe(false)
  expect(outdatedZero(indexed, partial, 20)).toBe(false)
  expect(outdatedZero(empty, zero, 20)).toBe(false)
  for (const row of [{ ...hint, blockType: undefined }, { ...hint, block_id: hint.root_id }, { ...hint, blockType: 'av' }]) {
    expect(match(catalog([{ path }], [row])[0], undefined, { status: '未确定' })).toBe(true)
  }
})

it('detects when reapplying a usage filter changes membership in all three views', () => {
  const filter = { status: '未确定' } as const
  const before = [empty].filter(file => match(file, undefined, filter))
  const after = [empty].filter(file => match(file, zero, filter))
  for (const mode of ['flat', 'folder', 'document'] as const) {
    expect(listChanged(groups(before, mode, ''), groups(after, mode, ''))).toBe(true)
  }
})
