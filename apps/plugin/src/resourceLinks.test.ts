import { expect, it } from 'vitest'
import { catalog, groups, type Asset } from './assets'
import { orderedSelection, resourceLinks } from './resourceLinks'

const a = 'assets/资料 库/A (B)/logo-20260101000000-abcdefg.png'
const b = 'assets/read me.pdf'
const c = 'assets/资料 库/A (B)/logo-20260101000000-abcdefh.png'
const paths = [a, b, c]
const files = catalog(paths.map(path => ({ path })), [])
const index = (files: Asset[]) => new Map(files.map(file => [file.path, file]))

it('copies a mixed selection as separate blocks, retaining complete IDs for equal labels', () => {
  const output = resourceLinks(files, index(files), true)
  expect(output?.split('\n\n')).toEqual([
    '![logo.png](assets/%E8%B5%84%E6%96%99%20%E5%BA%93/A%20%28B%29/logo-20260101000000-abcdefg.png)',
    '[read me.pdf](assets/read%20me.pdf)',
    '![logo.png](assets/%E8%B5%84%E6%96%99%20%E5%BA%93/A%20%28B%29/logo-20260101000000-abcdefh.png)',
  ])
  expect(resourceLinks([files[0]], index(files), false)).toBe(output!.split('\n\n')[0].slice(1))
})

it('uses rendered order across folders and documents and includes each selected path once', () => {
  const selection = new Set([c, b, a])
  const copyOrder = (mode: 'flat' | 'folder') => orderedSelection(groups(files, mode, ''), selection).map(f => f.path)
  expect(copyOrder('flat')).toEqual(paths)
  expect(copyOrder('folder')).toEqual([a, c, b])
  const docs = [
    { key: '1', title: 'First', files: [files[1], files[2]] },
    { key: '2', title: 'Second', files: [files[0], files[1]] },
  ]
  expect(orderedSelection(docs, selection).map(f => f.path)).toEqual([b, c, a])
  expect(orderedSelection(docs, new Set([a, b])).map(f => f.path)).toEqual([b, a])
  expect(orderedSelection(docs, new Set())).toEqual([])
})

it('keeps punctuation in labels and prevents file names from changing Markdown structure', () => {
  const special = catalog([{ path: 'assets/列 [1]#50%_a&b.txt' }], [])
  expect(resourceLinks(special, index(special), true)).toBe(
    '[列 \\[1\\]#50%\\_a\\&b.txt](assets/%E5%88%97%20%5B1%5D%2350%25_a%26b.txt)')
})

it('rejects an entire batch for an ambiguous encoding or a missing path', () => {
  const collision = catalog([{ path: 'assets/read%20me.pdf' }], [])
  expect(resourceLinks(files, index([...files, ...collision]), true)).toBeUndefined()
  expect(resourceLinks(files, index(files.slice(0, 2)), true)).toBeUndefined()
})
