import { t } from './usageMessages'
import { candidates } from './candidates'
import { safeSegment, type BlockLocation } from './assets'
import { post } from './workspace'
import type { Notebook } from './usage'

const validId = /^\d{14}-[a-z0-9]{7}$/

export async function bounded<T>(items: Iterable<T>, signal: AbortSignal, visit: (item: T) => Promise<void>) {
  const queue = items[Symbol.iterator]()
  async function worker() {
    while (!signal.aborted) {
      const next = queue.next()
      if (next.done) return
      await visit(next.value)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  signal.throwIfAborted()
}

async function read(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const response = await fetch('/api/file/getFile', {
    method: 'POST', body: JSON.stringify({ path }), headers: { 'Content-Type': 'application/json' }, signal,
  })
  if (!response.ok) throw new Error()
  return response.json()
}

async function listing(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const entries = await post('/api/file/readDir', { path }, signal)
  if (!Array.isArray(entries)) throw new Error()
  return entries
}

// Cache directory evidence only within the manual run. Never follow a guessed
// notebook, document directory, or storage link to discover more paths.
export function discovery(signal: AbortSignal, issues: string[]) {
  const cache = new Map<string, ReturnType<typeof listing>>()
  const found = candidates()
  const documents = new Map<string, BlockLocation>()
  const databaseNames = new Map<string, string>()
  function list(path: string) {
    const promise = cache.get(path) ?? listing(path, signal)
    cache.set(path, promise)
    return promise
  }
  async function child(parent: string, name: string) {
    const entries = await list(parent)
    const matches = entries.filter(entry => {
      if (typeof entry?.name !== 'string' || !safeSegment(entry.name)) throw new Error()
      return entry.name.toLowerCase() === name.toLowerCase()
    })
    if (!matches.length) return
    if (matches.length > 1 || matches[0].name !== name || matches[0].isSymlink !== false) throw new Error()
    return matches[0]
  }
  async function folder(parent: string, name: string) {
    if ((await child(parent, name))?.isDir !== true) throw new Error()
    return parent + '/' + name
  }

  async function scan(root: string, database: boolean) {
    const folders = [root]
    for (const path of folders) {
      signal.throwIfAborted()
      try {
        const entries = await list(path)
        const files: string[] = []
        for (const entry of entries) {
          const name = entry?.name
          if (typeof name !== 'string' || !safeSegment(name) || entry.isSymlink !== false) {
            issues.push(t('invalidEntry', { path }))
            continue
          }
          if (!database && entry.isDir && validId.test(name)) folders.push(path + '/' + name)
          const suffix = database ? '.json' : '.sy'
          if (!name.endsWith(suffix)) continue
          if (entry.isDir !== false || !validId.test(name.slice(0, -suffix.length))) {
            issues.push(t('invalidFile', { path: path + '/' + name }))
          } else files.push(name)
        }
        await bounded(files, signal, async name => {
          const file = path + '/' + name
          try {
            const data = await read(file, signal)
            if (database) {
              found.database(data, name.slice(0, -5))
              if (typeof data.name === 'string' && data.name.trim()) databaseNames.set(data.id, data.name)
            } else {
              const id = name.slice(0, -3)
              if (data.ID !== id) throw new Error()
              found.document(data)
              const title = data.Properties?.title
              if (typeof title === 'string' && title.trim()) {
                documents.set(id, { box: root.slice('/data/'.length), root_id: id, block_id: id, title, hpath: '' })
              }
            }
          } catch {
            signal.throwIfAborted()
            issues.push(t('parseFailed', { file }))
          }
        })
      } catch {
        signal.throwIfAborted()
        issues.push(t('directoryFailed', { path }))
      }
    }
  }

  const roots: string[] = []
  let reliable = true
  async function collect(books: Map<string, Notebook> | undefined, full: boolean) {
    try {
      const native = await post('/api/asset/getMissingAssets', {}, signal)
      if (!Array.isArray(native)) throw new Error()
      for (const row of native) {
        if (typeof row?.item !== 'string' || !row.item.startsWith('assets/')) issues.push(t('invalidHints'))
        else found.add(row.item)
      }
    } catch {
      signal.throwIfAborted()
      issues.push(t('hintsFailed'))
    }
    if (!books) {
      reliable = false
      issues.push(t('unknownScope'))
    }
    try {
      await folder('/data', 'assets')
    } catch {
      reliable = false
      issues.push(t('unknownAssets'))
    }
    for (const book of books?.values() ?? []) {
      signal.throwIfAborted()
      if (book.encrypted) continue
      try {
        if (!validId.test(book.id)) throw new Error()
        const root = await folder('/data', book.id)
        roots.push(root)
        if (full && book.closed) await scan(root, false)
      } catch {
        signal.throwIfAborted()
        reliable = false
        issues.push(t('unknownFolder', { name: book.name }))
      }
    }
    if (full) {
      try {
        const storage = await folder('/data', 'storage')
        if (await child(storage, 'av')) await scan(await folder(storage, 'av'), true)
      } catch {
        signal.throwIfAborted()
        issues.push(t('unknownDatabaseFolder'))
      }
    }
    if (found.invalid) issues.push(t('invalidPaths'))
    return found.paths
  }

  async function local(path: string) {
    if (!reliable) throw new Error()
    for (const root of roots) {
      let parent = root
      for (const part of path.split('/')) {
        const entry = await child(parent, part)
        if (!entry) break
        parent += '/' + part
        if (parent === root + '/' + path && entry.isDir === false) return true
        if (entry.isDir !== true || parent === root + '/' + path) throw new Error()
      }
    }
    return false
  }
  return { collect, local, documents, databaseNames }
}

// In 3.9.1 this exact response accompanies an absent file. It cannot prove
// absence by itself. A successful stat may also indicate a deferred asset.
export async function negativeStat(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const response = await fetch('/api/asset/statAsset', {
    method: 'POST', body: JSON.stringify({ path }), headers: { 'Content-Type': 'application/json' }, signal,
  })
  if (!response.ok) return false
  const result = await response.json()
  return result.code === 1 && result.msg === '' && result.data === null
}
