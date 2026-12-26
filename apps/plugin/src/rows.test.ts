import { expect, it } from 'vitest'
import { catalog, groups } from './assets'
import { orderedSelection } from './resourceLinks'
import { layout, mountedRanges, rowWindow, viewingSequence } from './rows'

it('browses expanded rows once per path and includes folded files in an explicit selection', () => {
  const [a, b, c] = catalog(['assets/a', 'assets/sub/a', 'assets/c'].map(path => ({ path })), [])
  const docs = [
    { key: 'first', title: 'First', files: [b, a] },
    { key: 'second', title: 'Second', files: [a, c] },
  ]
  const folded = new Set(['second'])
  expect(viewingSequence(a.path, [a], docs, new Set())).toEqual({
    selectedOnly: false, order: [b.path, a.path, c.path], index: 1,
  })
  expect(viewingSequence(b.path, [a, c], docs, folded)?.order).toEqual([b.path, a.path])
  expect(viewingSequence(a.path, [a, c], docs, folded)).toEqual({
    selectedOnly: true, order: [a.path, c.path], index: 0,
  })
  expect(viewingSequence(c.path, [], docs, folded)).toBeUndefined()
})

it('lays out nested folders before loose files and keeps folded selections in copy order', () => {
  const files = catalog(['assets/z', 'assets/a/b/c', 'assets/a/y'].map(path => ({ path })), [])
  const folders = groups(files, 'folder', '')
  const all = layout(folders, 'folder', new Set())
  expect(all.offsets).toEqual([0, 32, 64, 96, 130, 164, 198])
  expect(all.rows.map(row => row.depth)).toEqual([0, 1, 2, 2, 1, 0])
  expect(rowWindow(all.offsets, 63, 34, 0)).toEqual({ start: 1, end: 4 })
  const folded = layout(folders, 'folder', new Set(['assets/a']))
  expect(folded.rows.map(row => row.file?.name ?? row.group.title)).toEqual(['assets', 'a', 'z'])
  expect(orderedSelection(folders, new Set(files.map(file => file.path))).map(file => file.name)).toEqual(['c', 'y', 'z'])
})

it('gives repeated document occurrences independent positions', () => {
  const files = catalog([{ path: 'assets/file' }], [])
  const groups = ['first', 'second'].map(key => ({ key, title: key, files }))
  const { rows, offsets, positions } = layout(groups, 'document', new Set())
  expect(offsets).toEqual([0, 35, 69, 104, 138])
  expect(rows.map(row => positions.get(row.key))).toEqual([0, 1, 2, 3])
  expect(layout(groups, 'document', new Set(['first'])).offsets).toEqual([0, 35, 70, 104])
})

it('bounds mounted work at either end and after jumping or resizing with focus elsewhere', () => {
  const offsets = Array.from({ length: 10001 }, (_, i) => i * 34)
  expect(rowWindow(offsets, 0, 340)).toEqual({ start: 0, end: 16 })
  expect(rowWindow(offsets, 339660, 340)).toEqual({ start: 9984, end: 10000 })
  expect(rowWindow(offsets, 170000, 680)).toEqual({ start: 4994, end: 5026 })
  const middle = rowWindow(offsets, 170000, 340)
  expect(middle).toEqual({ start: 4994, end: 5016 })
  expect(mountedRanges(10000, middle, 1)).toEqual([{ start: 0, end: 3 }, middle])
  expect(mountedRanges(10000, middle, 9999)).toEqual([middle, { start: 9998, end: 10000 }])
  expect(mountedRanges(10000, middle, 5015)).toEqual([{ start: 4994, end: 5017 }])
  expect(rowWindow([0], 170000, 340)).toEqual({ start: 0, end: 0 })
})
