import { expect, it } from 'vitest'
import { catalog, groups } from './assets'
import { displayCount, forBrowsing, listChanged, systemFileNotice } from './observations'
import type { Observation } from './usage'

const path = 'assets/f.png'
const files = catalog([{ path }, { path: 'assets/z.png' }], [])
const observation: Observation = {
  path, time: 123, historical: false, complete: true, issues: [], excluded: [], notes: [], values: [],
}
const owner = { notebook: 'book', rootID: 'doc' }
const result = {
  ...observation,
  notes: [{ ...owner, blockID: 'a', type: 'link' }, { ...owner, blockID: 'a', type: 'title-image' }],
  values: [{ avID: 'av', valueID: 'cell', owners: [owner, { ...owner, rootID: 'doc2' }] }],
}

it('shows a zero only for a complete empty observation and keeps a lower bound for partial hits', () => {
  expect(displayCount()).toBe('—')
  expect(displayCount({ ...observation, complete: false })).toBe('—')
  expect(displayCount(observation)).toBe('0')
  expect(displayCount(result)).toBe('3')
  expect(displayCount({ ...result, complete: false })).toBe('≥3')
})

it.each([
  ['ocr-texts.json', 'OCR'],
  ['android-notification-texts.txt', 'Android 保活通知'],
])('identifies only the existing workspace system file %s', (name, purpose) => {
  const path = 'assets/' + name
  expect(systemFileNotice({ path })).toContain(purpose)
  expect(systemFileNotice({ path, unavailable: '缺失' })).toBeUndefined()
  expect(systemFileNotice({ path: 'assets/sub/' + name })).toBeUndefined()
  expect(systemFileNotice({ path: 'assets/copy-' + name })).toBeUndefined()
})

it('offers reapplication only when associations affect the displayed groups or ordering', () => {
  const projected = forBrowsing(files, new Map([[path, result]]), new Map())
  expect(files[0].documents.size).toBe(0)
  expect(projected[0].documents.size).toBe(2)
  for (const mode of ['flat', 'folder', 'document'] as const) {
    const before = groups(files, mode, '')
    const after = groups(projected, mode, '')
    expect(listChanged(before, after)).toBe(mode === 'document')
    expect(listChanged(after, groups(projected, mode, ''))).toBe(false)
  }
  expect(listChanged(groups(files, 'folder', ''), groups([...files].reverse(), 'folder', ''))).toBe(true)
})

it('reuses existing files when restored results add no new document associations', () => {
  const checked = new Map([[path, observation]])
  expect(forBrowsing(files, checked, new Map())[0]).toBe(files[0])
  checked.set(path, result)
  const projected = forBrowsing(files, checked, new Map())
  expect(forBrowsing(projected, checked, new Map())[0]).toBe(projected[0])
  expect(files[0].documents.size).toBe(0)
})
