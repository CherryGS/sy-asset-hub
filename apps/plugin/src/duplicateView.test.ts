import { expect, it } from 'vitest'
import { describe, noFilters, results, retainSelection } from './assets'
import { actionable, changeSelection, currentCopies, duplicateView, revealMode } from './duplicateView'
import { orderedSelection, resourceLinks } from './resourceLinks'
import { expandTarget } from './reveal'
import { matchesUsage, noUsageFilters } from './usageFilters'
import type { Observation } from './usage'

const a = 'assets/a.txt', b = 'assets/folder/b.bin', c = 'assets/c'
const files = [a, b, c].map(path => describe({ path, updated: 42000 }))
const live = new Map(files.map(file => [file.path, file]))
const copies = [a, b].map(path => ({ path, size: 10, statUpdated: 42888 }))
const report = { groups: [copies], gaps: [], canceled: false, time: 1, total: 3 }
const { members } = currentCopies(report, live)

it('keeps the whole group for a search or usage match, limiting batch actions to matched paths', () => {
  const zero: Observation = { path: a, time: 1, historical: false, complete: true, notes: [], values: [], issues: [], excluded: [] }
  const matches = files.filter(file => matchesUsage(file, file.path === a ? zero : undefined, 1,
    { ...noUsageFilters, status: '无引用' }))
  for (const subset of [matches, results(files, 'a.txt', noFilters, 'label', true)]) {
    const view = duplicateView(subset, members)
    expect(view.groups[0].files.map(file => file.detail)).toEqual(['assets', 'assets/folder'])
    expect(view.context).toEqual(new Set([b]))
    const active = actionable(new Set([a, b, c]), view.paths)
    expect(resourceLinks(orderedSelection(view.groups, active), live, true)).toBe('[a.txt](assets/a.txt)')
    expect(changeSelection(active, b, true, view.context)).toEqual({ selection: new Set(), inspect: b })
  }
  expect(duplicateView([files[2]], members).groups).toEqual([])
})

it('round trips through unchecked, empty and populated views, narrowing or explicitly replacing selection only on demand', () => {
  const shared = new Set([a, c])
  for (const state of [undefined, { ...report, groups: [] }, report]) {
    const view = duplicateView(files, currentCopies(state, live).members)
    expect(actionable(shared, view.paths)).toEqual(state === report ? new Set([a]) : new Set())
    expect([...actionable(shared)]).toEqual([a, c])
  }
  const active = actionable(shared, duplicateView(files, members).paths)
  expect(changeSelection(active, b, true).selection).toEqual(new Set([a, b]))
  expect(changeSelection(active, b, false).selection).toEqual(new Set([b]))
  expect(retainSelection(files.slice(1), shared)).toEqual(new Set([c]))
})

it('drops missing, unavailable and changed members and reveals a target in its group only when possible', () => {
  for (const changes of [undefined, { size: 9 }, { statUpdated: 42889 }, { updated: 43000 }, { local: false }, { unavailable: '缺失' as const }]) {
    const fresh = new Map(live)
    if (!changes) fresh.delete(b)
    else fresh.set(b, { ...files[1], ...changes })
    const visible = currentCopies(report, fresh)
    expect(visible.stale).toBe(true)
    expect(visible.members.size).toBe(0)
    expect(revealMode('duplicates', a, visible.members)).toBe('flat')
  }
  expect(revealMode('duplicates', b, members)).toBe('duplicates')
  expect(revealMode('duplicates', c, members)).toBe('flat')
  const { groups } = duplicateView(files, members)
  expect(expandTarget(groups, 'duplicates', b, new Set([groups[0].key]))).toEqual(new Set())
})
