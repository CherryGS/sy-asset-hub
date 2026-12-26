import { t } from './browserMessages'
import { distinguish, type Asset, type Group, type Mode } from './assets'
import type { DuplicateReport } from './duplicates'
import { bytes } from './format'

// readDir rounds to seconds. statAsset can additionally reveal changes within a second.
export function currentCopies(report: DuplicateReport | undefined, live: ReadonlyMap<string, Asset>, merge = (file: Asset) => file) {
  const members = new Map<string, Group>()
  let stale = false
  for (const copies of report?.groups ?? []) {
    const files: Asset[] = []
    for (const copy of copies) {
      const row = live.get(copy.path)
      const file = row && merge(row)
      if (!file || file.unavailable || file.local === false ||
        (file.size != null && file.size !== copy.size) ||
        (file.statUpdated != null && file.statUpdated !== copy.statUpdated) ||
        (file.updated != null && Math.floor(file.updated / 1000) !== Math.floor(copy.statUpdated / 1000))) {
        stale = true
      } else files.push(file)
    }
    if (files.length < 2) continue
    const group = { key: 'copies:' + copies[0].path, title: bytes(copies[0].size), files }
    for (const file of files) members.set(file.path, group)
  }
  return { members, stale }
}

export function duplicateView(matches: Asset[], members: ReadonlyMap<string, Group>) {
  // Order groups by their first match. Keep every match in the shared sort order.
  const groups = new Map<string, Group>()
  const paths = new Set<string>()
  const context = new Set<string>()
  for (const match of matches) {
    const source = members.get(match.path)
    if (!source) continue
    paths.add(match.path)
    const group = groups.get(source.key) ?? {
      ...source, title: t('group', { n: groups.size + 1 }) + ' · ' + source.title, files: [],
    }
    group.files.push(match)
    groups.set(group.key, group)
  }
  for (const group of groups.values()) {
    for (const file of members.get(group.files[0].path)!.files) {
      if (!paths.has(file.path)) {
        context.add(file.path)
        group.files.push(file)
      }
    }
    group.files = distinguish(group.files).map(file => ({ ...file, detail: file.detail || file.folder }))
  }
  return { groups: [...groups.values()], paths, context }
}

export function actionable(selection: Set<string>, matches?: ReadonlySet<string>) {
  return matches ? new Set([...selection].filter(path => matches.has(path))) : selection
}

export function changeSelection(active: Set<string>, path: string, multiple: boolean, context?: ReadonlySet<string>) {
  if (context?.has(path)) return { selection: new Set<string>(), inspect: path }
  const selection = multiple ? new Set(active) : new Set<string>()
  if (!selection.delete(path)) selection.add(path)
  return { selection }
}

export function revealMode(mode: Mode, path: string, members: ReadonlyMap<string, Group>): Mode {
  return mode === 'duplicates' && !members.has(path) ? 'flat' : mode
}
