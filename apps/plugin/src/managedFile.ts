import { resolveHint, safeSegment, type FileInfo } from './assets'
import { post } from './workspace'

const id = /^\d{14}-[a-z0-9]{7}$/

export function reference(raw: string | null) {
  if (!raw || !raw.startsWith('assets/')) return
  const [path, query, extra] = raw.split('#', 1)[0].split('?')
  if (extra !== undefined || path.trim() !== path || (query && /;|%(?![\da-f]{2})/i.test(query.replaceAll('&amp;', '&')))) return
  const params = new URLSearchParams(query?.replaceAll('&amp;', '&'))
  const box = params.get('box')
  if (box !== null && !id.test(box)) return
  if ([...params.keys()].filter(key => key.toLowerCase() === 'box').length !== Number(box !== null)) return
  const parts = path.split('/')
  if (parts.length > 128 || !parts.every(safeSegment)) return
  try {
    const decoded = parts.map(decodeURIComponent)
    if (!decoded.every(part => safeSegment(part) && !/[?#\r\n\t]|%[\da-f]{2}/i.test(part))) return
    return { path, decoded: decoded.join('/'), box }
  } catch {
    return
  }
}

type Target = NonNullable<ReturnType<typeof reference>>

async function directory(path: string, signal: AbortSignal) {
  const entries = await post('/api/file/readDir', { path }, signal)
  if (!Array.isArray(entries)) throw new Error()
  const names = new Map<string, typeof entries[number]>()
  for (const entry of entries) {
    if (!entry?.name || names.has(entry.name)) throw new Error()
    names.set(entry.name, entry)
  }
  return names
}

// A directory cache lives for one completion only. Check both spellings from
// /data down, including the assets root, before choosing a storage identity.
export async function managedFiles(targets: Target[], signal: AbortSignal, editorBox?: string) {
  const directories = new Map<string, ReturnType<typeof directory>>()
  async function inspect(path: string): Promise<FileInfo | undefined> {
    let folder = '/data'
    const parts = path.split('/')
    for (const [index, part] of parts.entries()) {
      signal.throwIfAborted()
      const pending = directories.get(folder) ?? directory(folder, signal)
      directories.set(folder, pending)
      const entry = (await pending).get(part)
      if (!entry) return
      if (entry.isSymlink !== false) throw new Error()
      if (index === parts.length - 1) {
        if (entry.isDir !== false) return
        return { path, updated: entry.updated ? entry.updated * 1000 : undefined }
      }
      if (entry.isDir !== true) return
      folder += '/' + part
    }
  }

  let books: ReturnType<typeof notebooks> | undefined
  function notebooks() {
    return post('/api/notebook/lsNotebooks', {}, signal).then(data => data?.notebooks ?? [])
  }
  async function verify({ path, decoded, box }: Target) {
    if (editorBox || box) {
      const list = await (books ??= notebooks())
      for (const notebook of [editorBox, box]) {
        if (!notebook) continue
        const matches = list.filter(book => book?.id === notebook)
        if (matches.length !== 1 || matches[0]?.encrypted !== false) return
      }
    }
    const files = new Map<string, FileInfo>()
    for (const candidate of new Set([path, decoded])) {
      const file = await inspect(candidate)
      if (file) files.set(candidate, file)
    }
    const identity = resolveHint(path, files)
    if (!identity) return
    if (box) {
      // resolveAssetPath may fetch a deferred asset. Stat the qualified
      // reference first, then accept only the exact ordinary global fallback.
      const body = { path: identity + '?box=' + box }
      const stat = await post('/api/asset/statAsset', body, signal)
      if (!stat || stat.downloaded === false || !Number.isSafeInteger(stat.size) || stat.size < 0) return
      const { workspaceDir } = await post('/api/system/getWorkspaceInfo', {}, signal)
      if (!workspaceDir) return
      const absolute = await post('/api/asset/resolveAssetPath', body, signal)
      if (absolute.replaceAll('\\', '/') !== workspaceDir.replaceAll('\\', '/').replace(/\/$/, '') + '/data/' + identity) return
    }
    return files.get(identity)
  }
  const found = new Map<string, FileInfo>()
  const queue = targets.values()
  async function worker() {
    for (const target of queue) {
      if (signal.aborted) return
      const file = await verify(target).catch(() => undefined)
      if (file) found.set(file.path, file)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker))
  return signal.aborted ? [] : [...found.values()]
}
