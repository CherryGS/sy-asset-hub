import { safeSegment } from './assets'
import { post } from './workspace'

const id = /^\d{14}-[a-z0-9]{7}$/

async function entries(directory: string, signal: AbortSignal) {
  const list = await post('/api/file/readDir', { path: directory }, signal)
  if (!Array.isArray(list) || list.some(item => !item?.name)) throw new Error('Invalid directory')
  return list
}

// A private directory affects placement of new uploads. For an existing
// reference only a possible local copy of that specific file is ambiguous.
export async function editorScope(notebook: string, root: string, path: string | undefined, signal: AbortSignal,
  existing?: { path: string; decoded: string }) {
  if (!id.test(notebook) || !id.test(root)) return 'unknown'
  const boxes = await post('/api/notebook/lsNotebooks', {}, signal)
  const box = boxes?.notebooks?.find(item => item?.id === notebook)
  if (box?.encrypted) return 'private'
  if (box?.encrypted !== false || box.closed !== false) return 'unknown'

  const block = await post('/api/block/getBlockInfo', { id: root, notebook }, signal)
  if (!block || block.box !== notebook || block.rootID !== root || !block.path?.startsWith('/')) return 'unknown'
  if (path && path !== block.path) return 'unknown'
  const parents = block.path.slice(1).split('/')
  if (parents.pop() !== root + '.sy' || !parents.every(item => id.test(item))) return 'unknown'

  const base = '/data/' + notebook
  async function hasAssets(directory: string) {
    const list = await entries(directory, signal)
    if (!existing) return list.some(item => item.name.toLowerCase() === 'assets')
    for (const candidate of new Set([existing.path, existing.decoded])) {
      let current = directory
      let children = list
      const parts = candidate.split('/')
      for (const [i, part] of parts.entries()) {
        if (!safeSegment(part)) return true
        const matches = children.filter(item => item.name.toLowerCase() === part.toLowerCase())
        if (!matches.length) break
        const [item] = matches
        if (i === parts.length - 1 || matches.length !== 1 || item.isSymlink !== false || item.isDir !== true) return true
        current += '/' + item.name
        children = await entries(current, signal)
      }
    }
    return false
  }
  // Overlap independent notebook lookups, but never wait for a slow parent
  // when the notebook already establishes private placement.
  const notebookAssets = hasAssets(base)
  const parentAssets = parents.length ? hasAssets(base + '/' + parents.join('/')).catch(() => undefined) : false
  if (await notebookAssets) return 'private'
  const privateParent = await parentAssets
  if (privateParent) return 'private'
  return privateParent == null ? 'unknown' : 'global'
}

export async function importScope(notebook: string, root: string, path: string | undefined, folder: string | undefined, signal: AbortSignal) {
  const scope = await editorScope(notebook, root, path, signal)
  if (scope !== 'global' || !folder) return scope

  // Check each existing component before descending. The kernel creates missing directories.
  const existing = new Set<string>()
  let directory = '/data'
  for (const segment of folder.split('/')) {
    const list = await entries(directory, signal)
    // A successful return to an exact path seen before submission confirms reuse.
    // Only use directories already needed here. Never crawl other months on import.
    const prefix = directory === '/data' ? '' : directory.slice('/data/'.length) + '/'
    let item
    for (const entry of list) {
      if (!item && entry.name.toLowerCase() === segment) item = entry
      if (prefix && entry.isDir === false && entry.isSymlink === false && safeSegment(entry.name) && !/[?#%]/.test(entry.name)) {
        existing.add(prefix + entry.name)
      }
    }
    if (!item) break
    if (item.isSymlink !== false || item.isDir !== true || item.name !== segment) return 'unknown'
    directory += '/' + segment
  }
  return { folder, existing }
}
