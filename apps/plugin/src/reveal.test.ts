import { expect, it } from 'vitest'
import { catalog, groups, noFilters } from './assets'
import { noUsageFilters } from './usageFilters'
import { expandTarget, revealConditions } from './reveal'
import { layout, revealPosition, rowWindow } from './rows'

const path = 'assets/a/b/file.png'
const [file] = catalog([{ path, updated: new Date(2026, 5, 1).getTime(), size: 2048 }], [{
  path, block_id: 'p', box: 'a', root_id: 'd', title: 'travel', hpath: '', excerpt: '', blockType: 'p',
}])

it('retains matching search, type, source, status and individual bounds', () => {
  const filters = {
    ...noFilters, ...noUsageFilters, minimum: '1', maximum: '1.5', from: '2026-07-01', through: '2026-12-01',
    types: new Set(['.png']), folder: 'assets/elsewhere', status: '有引用' as const,
    notebook: 'other', sources: new Set(['正文'] as const),
  }
  const retained = { ...filters, maximum: '', from: '', notebook: '', folder: '' }
  expect(revealConditions(file, file, filters, 'travel', undefined, 1)).toEqual({ filters: retained, search: 'travel' })
  const unchanged = revealConditions(file, file, retained, 'wrong', undefined, 1)
  expect(unchanged.filters).toBe(retained)
  expect(unchanged.search).toBe('')
})

it('expands only the ancestor chain, finds a distant virtual row and leaves a visible row in place', () => {
  const others = catalog(Array.from({ length: 2000 }, (_, i) => ({ path: 'assets/a/b/' + i })), [])
  const tree = groups([...others, file], 'folder', '')
  const folds = expandTarget(tree, 'folder', path, new Set(['assets', 'assets/a', 'assets/a/b', 'assets/ab']))
  expect(folds).toEqual(new Set(['assets/ab']))
  const { rows, offsets } = layout(tree, 'folder', folds)
  const { top, index } = revealPosition(rows, offsets, path, 0, 340)!
  expect(rows[index].file?.path).toBe(path)
  expect(rowWindow(offsets, top, 340).end).toBe(rows.length)
  expect(revealPosition(rows, offsets, path, top - 20, 340)).toEqual({ top: top - 20, index })
})

it('prefers an open document and expands one folded occurrence when necessary', () => {
  const docs = ['one', 'two'].map(key => ({ key, title: key, files: [file] }))
  const folded = new Set(['one', 'other'])
  expect(expandTarget(docs, 'document', path, folded)).toBe(folded)
  expect(expandTarget(docs, 'document', path, new Set([...folded, 'two']))).toEqual(new Set(['two', 'other']))
})
