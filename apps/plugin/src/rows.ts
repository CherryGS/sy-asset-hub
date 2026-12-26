import type { Asset, Group, Mode } from './assets'

export type Row = { key: string; group: Group; depth: number; file?: Asset }

// Snapshot the whole sequence on entry, independent of the virtual scroll window.
// Explicit selections retain their own order even inside collapsed groups.
export function viewingSequence(start: string, selected: Asset[], groups: Group[], collapsed: ReadonlySet<string>) {
  const selectedOnly = selected.length > 1 && selected.some(file => file.path === start)
  const paths = new Set<string>()
  function visit(items: Group[]) {
    for (const group of items) {
      if (collapsed.has(group.key)) continue
      if (group.children) visit(group.children)
      for (const file of group.files) paths.add(file.path)
    }
  }
  if (selectedOnly) {
    for (const file of selected) paths.add(file.path)
  } else visit(groups)
  const order = [...paths]
  const index = order.indexOf(start)
  if (index >= 0) return { order, index, selectedOnly }
}

export function revealPosition(rows: Row[], offsets: number[], path: string, top: number, height: number) {
  let nearest: { index: number; top: number } | undefined
  for (const [i, row] of rows.entries()) {
    if (row.file?.path !== path) continue
    if (offsets[i] >= top && offsets[i + 1] <= top + height) return { index: i, top }
    const center = Math.max(0, (offsets[i] + offsets[i + 1] - height) / 2)
    if (!nearest || Math.abs(center - top) < Math.abs(nearest.top - top)) nearest = { index: i, top: center }
  }
  return nearest
}

export function layout(groups: Group[], mode: Mode, collapsed: ReadonlySet<string>) {
  const rows: Row[] = []
  const offsets = [0]
  const positions = new Map<string, number>()
  function append(row: Row, height: number) {
    positions.set(row.key, rows.length)
    offsets.push(offsets[rows.length] + height)
    rows.push(row)
  }
  function visit(group: Group, depth: number) {
    if (group.key) {
      append({ key: group.key, group, depth }, mode === 'document' ? 35 : 32)
      if (collapsed.has(group.key)) return
    }
    for (const child of group.children ?? []) visit(child, depth + 1)
    for (const file of group.files) {
      append({ key: group.key + '\0' + file.path, group, depth, file }, 34)
    }
  }
  for (const group of groups) visit(group, 0)
  return { rows, offsets, positions }
}

export function rowWindow(offsets: number[], top: number, height: number, overscan = 6) {
  const count = offsets.length - 1
  function lowerBound(y: number) {
    let low = 0, high = count
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (offsets[middle] < y) low = middle + 1
      else high = middle
    }
    return low
  }
  const start = lowerBound(top)
  const first = offsets[start] > top ? start - 1 : start
  return { start: Math.max(0, first - overscan), end: Math.min(count, lowerBound(top + height) + overscan) }
}

// A wheel scroll can leave the focused row far outside the window. Keep its
// neighbours mounted too so native Tab and Shift+Tab still visit adjacent rows.
export function mountedRanges(count: number, range: { start: number; end: number }, focus?: number) {
  if (focus == null) return [range]
  const pin = { start: Math.max(0, focus - 1), end: Math.min(count, focus + 2) }
  if (pin.end < range.start) return [pin, range]
  if (pin.start > range.end) return [range, pin]
  return [{ start: Math.min(pin.start, range.start), end: Math.max(pin.end, range.end) }]
}
