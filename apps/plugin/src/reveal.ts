import { filterRanges, noFilters, results, type Asset, type Filters, type Group, type Mode } from './assets'
import { matchesUsage, noUsageFilters, type UsageFilters } from './usageFilters'
import type { Observation } from './usage'

type Conditions = Filters & UsageFilters

export function revealConditions(file: Asset, browsing: Asset, filters: Conditions, search: string,
  checked: Observation | undefined, indexedAt: number) {
  const matches = (subset: Partial<Filters>, text = '') =>
    !!results([browsing], text, { ...noFilters, unit: filters.unit, ...subset }, 'label', true).length
  let next = filters
  const { sizeError, dateError } = filterRanges(filters)
  for (const key of ['availability', 'types', 'folder', 'minimum', 'maximum', 'from', 'through', 'unknownSize', 'unknownDate'] as const) {
    if (sizeError && (key === 'minimum' || key === 'maximum')) continue
    if (dateError && (key === 'from' || key === 'through')) continue
    if (!matches({ [key]: filters[key], recursive: filters.recursive })) next = { ...next, [key]: noFilters[key] }
  }
  const usage = (subset: Partial<UsageFilters>) => matchesUsage(file, checked, indexedAt, { ...noUsageFilters, ...subset })
  if (!usage(filters)) {
    for (const key of ['status', 'sources', 'notebook'] as const) {
      if (!usage({ [key]: filters[key] })) next = { ...next, [key]: noUsageFilters[key] }
    }
    // The source and notebook may match different hits. Keep the notebook.
    if (!usage(next)) next = { ...next, sources: noUsageFilters.sources }
  }
  return { filters: next, search: matches({}, search) ? search : '' }
}

export function expandTarget(groups: Group[], mode: Mode, path: string, collapsed: Set<string>) {
  if (!collapsed.size || mode === 'flat') return collapsed
  const next = new Set(collapsed)
  if (mode === 'folder') {
    for (const key of collapsed) if (path.startsWith(key + '/')) next.delete(key)
  } else {
    const parents = groups.filter(group => group.files.some(file => file.path === path))
    if (parents.length && parents.every(group => collapsed.has(group.key))) next.delete(parents[0].key)
  }
  return next.size === collapsed.size ? collapsed : next
}
