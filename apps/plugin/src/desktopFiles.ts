/// <reference types="node" />
import type { BigIntStats } from 'node:fs'
import type { DirectoryEntry } from 'siyuan'
import { safeSegment } from './assets'

type Files = typeof import('node:fs/promises')
export type Entry = DirectoryEntry & { metadata?: ReturnType<typeof metadata> }

function component(name: string) {
  return safeSegment(name) && !/[<>?"*|]|\p{Cc}|\p{Cs}|[ .]$/u.test(name)
    && !/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)
}

export function rootPath(value: string) {
  const path = value.replaceAll('/', '\\').replace(/\\$/, '')
  if (!/^[a-z]:\\/i.test(path) || !path.slice(3).split('\\').every(component)) throw new Error('工作空间路径无效')
  return path
}

function metadata(stat: BigIntStats) {
  const size = Number(stat.size)
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('文件大小无效')
  return { size, created: Number(stat.birthtimeMs), updated: Number(stat.mtimeMs), downloaded: true }
}

function same(a: BigIntStats, b: BigIntStats) {
  if (!a.ino || a.ino !== b.ino || a.dev !== b.dev) throw new Error('文件或目录已变化')
}

// Walk from the drive down so even the workspace itself cannot hide a
// junction. Native Windows realpath also expands short names and casing.
export async function desktopFiles(fs: Files, root: string, backup: string | undefined, signal: AbortSignal,
  check: () => void) {
  const roots = new Map<string, BigIntStats>()
  async function folder(path: string) {
    check()
    let current = path.slice(0, 2)
    for (const name of path.slice(3).split('\\')) {
      current += '\\' + name
      const info = await fs.lstat(current, { bigint: true })
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('无法确认安全目录')
      const pinned = roots.get(current)
      if (pinned) same(pinned, info)
      else if (current === root || current === root + '\\data') roots.set(current, info)
      check()
    }
    if (await fs.realpath(path) !== path) throw new Error('目录指向不符')
    check()
  }
  await folder(root)
  const data = root + '\\data'
  await folder(data)

  async function directory(path: string) {
    const allowed = path === '/' || path === '/data' || path === '/data/assets' || path.startsWith('/data/assets/')
      || (backup && (path === '/asset-hub-backups' || path === backup || path.startsWith(backup + '/')))
    if (!allowed || (path !== '/' && !path.slice(1).split('/').every(component))) throw new Error('目录路径无效')
    const parent = path === '/' ? root : root + path.replaceAll('/', '\\')
    await folder(parent)
    const names = await fs.readdir(parent)
    if (!Array.isArray(names)) throw new Error('目录数据异常')
    const entries: Entry[] = []
    async function describe(name: string): Promise<Entry> {
      const file = parent + '\\' + name
      const skipped = { name, isDir: false, isSymlink: true, updated: 0 }
      // Keep unsafe names visible to collision and empty-directory checks.
      if (!component(name)) return skipped
      const info = await fs.lstat(file, { bigint: true })
      if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) return skipped
      const entry: Entry = { name, isDir: info.isDirectory(), isSymlink: false, updated: Math.floor(Number(info.mtimeMs) / 1000) }
      if (info.isFile() && path.startsWith('/data/assets') && !/[?#%]/.test(path + '/' + name)) {
        if (await fs.realpath(file) !== file) return skipped
        entry.metadata = metadata(info)
      }
      return entry
    }
    for (let i = 0; i < names.length; i += 16) {
      check()
      entries.push(...await Promise.all(names.slice(i, i + 16).map(describe)))
    }
    check()
    return entries
  }

  async function fileInfo(path: string) {
    if (!path.startsWith('assets/') || !path.split('/').every(component)) throw new Error('资源路径无效')
    const file = data + '\\' + path.replaceAll('/', '\\')
    await folder(file.slice(0, file.lastIndexOf('\\')))
    const info = await fs.lstat(file, { bigint: true }).catch(error => {
      if (error?.code !== 'ENOENT') throw error
    })
    if (!info) return
    if (info.isSymbolicLink() || !info.isFile() || await fs.realpath(file) !== file) throw new Error('无法确认普通文件')
    check()
    return { file, info }
  }

  async function stat(path: string) {
    const result = await fileInfo(path)
    return result && metadata(result.info)
  }

  async function open(path: string, size: number) {
    const before = await fileInfo(path)
    if (!before || metadata(before.info).size !== size) throw new Error('资源文件已变化')
    const handle = await fs.open(before.file, 'r')
    let closing: Promise<void> | undefined
    function close() {
      signal.removeEventListener('abort', abort)
      return closing ??= handle.close()
    }
    function abort() { void close().catch(() => {}) }
    signal.addEventListener('abort', abort)
    try {
      check()
      const opened = await handle.stat({ bigint: true })
      same(before.info, opened)
      const after = await fileInfo(path)
      if (!after || !opened.isFile() || metadata(opened).size !== size) throw new Error('文件打开失败')
      same(after.info, opened)
      let remaining = size
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            check()
            const buffer = new Uint8Array(Math.min(65536, remaining + 1))
            const { bytesRead } = await handle.read(buffer)
            check()
            if (bytesRead > remaining || (!bytesRead && remaining)) throw new Error('文件长度不符')
            if (!bytesRead) {
              const end = await handle.stat({ bigint: true })
              if (opened.mtimeNs !== end.mtimeNs || opened.size !== end.size) throw new Error('读取时文件已变化')
              await close()
              controller.close()
            } else {
              remaining -= bytesRead
              controller.enqueue(buffer.subarray(0, bytesRead))
            }
          } catch (error) {
            await close()
            throw error
          }
        },
        cancel: close,
      }, { highWaterMark: 0 }).getReader()
    } catch (error) {
      await close()
      throw error
    }
  }
  return { directory, stat, open, roots }
}
