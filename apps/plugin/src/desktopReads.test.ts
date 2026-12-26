import { afterEach, expect, it, vi } from 'vitest'
import { desktopReads, enableDesktopReads } from './desktopReads'
import { inventory, metadata } from './workspace'
import { checkDuplicates } from './duplicateCheck'
import { inspectFiles } from './migrationFiles'
import { previewMigration } from './migration'

const origin = 'https://127.0.0.1:6816'
const root = 'C:\\Work space'
const data = root + '\\data'
const assets = data + '\\assets'
const name = '附件 1-20240229235959-abc1234.bin'
const path = 'assets/' + name
const file = assets + '\\' + name
const version = '3.9.1'
const signal = new AbortController().signal
let unload: () => void

afterEach(() => {
  unload()
  vi.unstubAllGlobals()
})

// Keep Windows and Electron boundary tests runnable on other platforms.
function desktop(frontend = 'desktop') {
  const system = { workspaceDir: root, dataDir: data + '\\', kernelVersion: version }
  const ipc = { kernelMode: 'local', kernelOrigin: origin, ownsKernel: true }
  const workspace = { workspaceDir: root.replaceAll('\\', '/'), siyuanVer: version }
  const invoke = vi.fn(async (): Promise<unknown> => ipc)
  const folders = new Map([[root, ['data']], [data, ['assets']], [assets, [name, 'same', 'different']]])
  const content = new Map([[file, 'abc'], [assets + '\\same', 'abc'], [assets + '\\different', 'abd']])
  const links = new Set<string>()
  const close = vi.fn(async () => {})
  const options = { ino: 2n, handle: 2n, mtime: 1999999900n }
  function info(p: string) {
    if (!folders.has(p) && !content.has(p) && !links.has(p)) throw Object.assign(new Error(), { code: 'ENOENT' })
    return {
      dev: 1n, ino: options.ino, size: BigInt(content.get(p)?.length ?? 0),
      mtimeNs: options.mtime, mtimeMs: options.mtime / 1000000n, birthtimeMs: 1111n,
      isFile: () => content.has(p), isDirectory: () => folders.has(p), isSymbolicLink: () => links.has(p),
    }
  }
  const fs = {
    lstat: vi.fn(async (p: string) => info(p)), realpath: vi.fn(async (p: string) => p),
    readdir: vi.fn(async (p: string) => folders.get(p)),
    open: vi.fn(async (p: string) => {
      let offset = 0
      return {
        close, stat: async () => ({ ...info(p), ino: options.handle }),
        read: async (buffer: Uint8Array) => {
          const text = content.get(p)!
          if (offset >= text.length) return { bytesRead: 0 }
          buffer[0] = text.charCodeAt(offset++)
          return { bytesRead: 1 }
        },
      }
    }),
  }
  const load = vi.fn((module: string) => {
    if (module === 'electron') return { ipcRenderer: { invoke } }
    if (module === 'original-fs') return { promises: fs }
    throw new Error(module)
  })
  const host = {
    process: { platform: 'win32', versions: { electron: '40.0.0' } },
    require: load, location: { origin }, siyuan: { config: { system } },
  }
  vi.stubGlobal('window', host)
  const remote = { size: 3, updated: 1999, downloaded: false }
  const api = vi.fn(async (route: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    if (route.endsWith('getWorkspaceInfo')) {
      return Object.defineProperty(Response.json({ code: 0, data: workspace }), 'url', { value: origin + route })
    }
    if (route.endsWith('statAsset')) return Response.json(body.path === path ? { code: 0, data: remote }
      : { code: 1, data: null, msg: '' })
    if (route.endsWith('lsNotebooks')) return Response.json({ code: 0, data: { notebooks: [] } })
    if (route.endsWith('findAssetReferences')) return Response.json({ code: 0, data: {
      items: body.paths.map((oldPath: string) => ({ oldPath, ok: true, references: [] })), skippedNotebooks: [],
    } })
    throw new Error(route)
  })
  vi.stubGlobal('fetch', api)
  unload = enableDesktopReads(() => frontend)
  return { host, system, invoke, load, api, ipc, workspace, fs, content, folders, links, close, options, remote }
}

it('binds only for the current desktop lifecycle and fresh local kernel', async () => {
  const { load, api } = desktop('browser-desktop')
  expect(await desktopReads(signal)).toBeUndefined()
  expect(load).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
  unload()
  const { invoke, system, fs } = desktop('desktop-window')
  const local = (await desktopReads(signal))!
  expect(invoke).toHaveBeenCalledWith('siyuan-get', { cmd: 'kernelConnection' })
  system.dataDir = 'D:/tmp/data'
  fs.lstat.mockClear()
  await expect(local.stat(path)).rejects.toThrow()
  expect(fs.lstat).not.toHaveBeenCalled()
  unload()
  expect(await desktopReads(signal)).toBeUndefined()
})

it('rejects missing, remote, malformed or conflicting evidence before acquiring fs', async () => {
  const { host, system, ipc, invoke, workspace, load, api } = desktop()
  const unavailable = async () => expect(await desktopReads(signal)).toBeUndefined()
  invoke.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error())
  await unavailable()
  await unavailable()
  for (const override of [{ kernelMode: 'remote' }, { ownsKernel: 1 }, { kernelOrigin: origin + '0' }]) {
    invoke.mockResolvedValueOnce({ ...ipc, ...override })
    await unavailable()
  }
  expect(await desktopReads(signal, 'D:/elsewhere')).toBeUndefined()
  api.mockResolvedValueOnce(Response.json({ code: 0, data: workspace }))
  await unavailable()
  workspace.workspaceDir = 'C:/elsewhere'
  await unavailable()
  workspace.workspaceDir = root
  system.kernelVersion = '3.9.2'
  await unavailable()
  system.kernelVersion = version
  host.process.platform = 'darwin'
  await unavailable()
  host.process.platform = 'win32'
  system.dataDir = 'C:/foo/data'
  await unavailable()
  expect(load).not.toHaveBeenCalledWith('original-fs')
})

it('cancels a pending IPC request and rejects a later binding failure', async () => {
  const { invoke, ipc } = desktop()
  invoke.mockImplementationOnce(() => new Promise(() => {}))
  const request = new AbortController()
  const pending = desktopReads(request.signal)
  request.abort()
  await expect(pending).rejects.toThrow()
  const local = (await desktopReads(signal))!
  ipc.ownsKernel = false
  await expect(local.revalidate()).rejects.toThrow()
  ipc.ownsKernel = true
  await expect(local.stat(path)).rejects.toThrow()
  await expect(local.revalidate()).rejects.toThrow()
})

it('rejects unsafe paths before any native use, including other backup runs', async () => {
  const { fs } = desktop()
  const backup = '/asset-hub-backups/' + 'a'.repeat(32)
  const local = (await desktopReads(signal, root, backup))!
  fs.lstat.mockClear()
  for (const bad of ['../a', 'x/./a', 'x//a', 'a\\b', 'a:b', 'C:foo', '//server', '\\\\?\\C:',
    'x\0', 'x.', 'x ', 'nul.txt', 'COM¹', 'conin$', 'LPT9 .x', 'x?']) {
    await expect(local.stat('assets/' + bad)).rejects.toThrow()
    await expect(local.directory('/data/assets/' + bad)).rejects.toThrow()
  }
  await expect(local.directory(backup + '0')).rejects.toThrow()
  await expect(local.directory('/data/storage')).rejects.toThrow()
  await expect(local.open('other/a', 1)).rejects.toThrow()
  expect(fs.lstat).not.toHaveBeenCalled()
})

it('never follows linked files or ancestors and preserves partial inventories', async () => {
  const { links, fs, folders } = desktop()
  links.add(file)
  folders.get(assets)!.push('literal%20name', 'NUL.')
  links.add(assets + '\\literal%20name')
  const result = await inventory(signal)
  expect(result.partial).toBe(true)
  expect(result.files.map(f => f.path)).toEqual(['assets/same', 'assets/different'])
  expect(fs.realpath).not.toHaveBeenCalledWith(file)
  const local = (await desktopReads(signal))!
  links.add(assets)
  fs.realpath.mockClear()
  await expect(local.open(path, 3)).rejects.toThrow()
  expect(fs.realpath).not.toHaveBeenCalled()
  expect(fs.open).not.toHaveBeenCalled()
  links.add(root)
  expect(await desktopReads(signal)).toBeUndefined()
})

it('reuses whole-second directory times and exact millisecond file stats, deferring placeholders to SiYuan', async () => {
  const { content, remote } = desktop()
  const local = (await desktopReads(signal))!
  const entry = (await inventory(signal)).files[0]
  expect(entry).toEqual({ path, size: 3, updated: 1000, statUpdated: 1999, local: true })
  expect(await local.stat(path)).toMatchObject({ created: 1111, updated: 1999 })
  content.delete(file)
  expect(await metadata({ path }, signal, local)).toMatchObject({ size: 3, local: false })
  remote.downloaded = true
  await expect(metadata({ path }, signal, local)).rejects.toThrow()
})

it('compares short chunks, closes every stream at EOF and keeps only byte-identical groups', async () => {
  const { api, close } = desktop()
  const { report } = await checkDuplicates(signal, () => {})
  expect(report.gaps).toEqual([])
  expect(report.groups.map(group => group.map(f => f.path).sort())).toEqual([[path, 'assets/same'].sort()])
  expect(close).toHaveBeenCalledTimes(3)
  expect(api.mock.calls.every(([route]) => route.endsWith('getWorkspaceInfo'))).toBe(true)
})

it('rejects premature EOF or identity changes and closes on failure, cancel and abort', async () => {
  const { options, close, content } = desktop()
  const request = new AbortController()
  const local = (await desktopReads(request.signal))!
  options.handle++
  await expect(local.open(path, 3)).rejects.toThrow()
  options.handle--
  const reader = await local.open(path, 3)
  content.set(file, '')
  await expect(reader.read()).rejects.toThrow()
  content.set(file, 'abc')
  await (await local.open(path, 3)).cancel()
  const active = await local.open(path, 3)
  request.abort()
  await expect(active.read()).rejects.toThrow()
  expect(close).toHaveBeenCalledTimes(4)
})

it('uses native migration checks but still consults statAsset for destination vacancy', async () => {
  const { api, fs, close } = desktop()
  const review = await previewMigration(signal, { path })
  expect(review.rows[0]).toMatchObject({ path, count: 0, created: 1111, size: 3, statUpdated: 1999 })
  const stats = api.mock.calls.filter(([route]) => route.endsWith('statAsset'))
  expect(stats.map(([, init]) => JSON.parse(String(init.body)).path)).toEqual([review.rows[0].target])
  const local = (await desktopReads(signal, root, review.backup))!
  const pass = inspectFiles(signal, local)
  await pass.verify(await pass.asset(path), await pass.asset('assets/same'))
  expect(close).toHaveBeenCalledTimes(2)
  fs.readdir.mockRejectedValueOnce(new Error())
  await expect(inspectFiles(signal, local).asset(path)).rejects.toThrow()
  expect(api.mock.calls.some(([route]) => route.endsWith('readDir') || route.endsWith('getFile'))).toBe(false)
})
