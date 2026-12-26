import type { Asset } from './assets'

// Use the sorted result set. Only a small window of rows is mounted at once.
export function selectRange(files: readonly Pick<Asset, 'path'>[], anchor: string | undefined, path: string,
  keep?: ReadonlySet<string>) {
  const start = files.findIndex(file => file.path === anchor)
  const end = files.findIndex(file => file.path === path)
  if (end < 0 || start < 0) return
  const next = new Set<string>()
  for (let i = 0; i < files.length; i++) {
    const key = files[i].path
    if (keep?.has(key) || (i >= Math.min(start, end) && i <= Math.max(start, end))) next.add(key)
  }
  // The last inserted path is the current file for the reference pane.
  next.delete(path)
  next.add(path)
  return next
}
