import { afterEach, expect, it, vi } from 'vitest'
import { managedFiles, reference } from './managedFile'
import { checkRequested, editorMenus, tabInbox } from './editor'
import type { UsageService } from './usage'
import { workspaceFiles } from './useWorkspace'

const notebook = '20261226000000-aaaaaaa'
const root = '20261226000000-bbbbbbb'
const name = 'a b-20261226000000-ccccccc.png'
const path = 'assets/sub/' + name
const encoded = path.replace(' ', '%20')
const qualified = encoded + '?box=' + notebook
const signal = new AbortController().signal
const entry = (name: string, isDir = false) => ({ name, isDir, isSymlink: false, updated: 22 })

function host() {
  const directories: Record<string, ReturnType<typeof entry>[]> = {
    '/data': [entry('assets', true)],
    '/data/assets': [entry('sub', true)],
    '/data/assets/sub': [entry(name), entry('a b.png')],
  }
  const data = {
    lsNotebooks: { notebooks: [{ id: notebook, encrypted: false, closed: false }] },
    getBlockInfo: { box: notebook, rootID: root, path: '/' + root + '.sy' },
    getWorkspaceInfo: { workspaceDir: 'C:\\Test\\' },
    statAsset: { size: 1, downloaded: true },
    resolveAssetPath: 'C:/Test/data/' + path,
  }
  const calls: string[][] = []
  vi.stubGlobal('fetch', async (route: string, options: RequestInit) => {
    const action = route.split('/').at(-1) as keyof typeof data | 'readDir'
    const { path } = JSON.parse(String(options.body))
    calls.push([action, path])
    return Response.json({ code: 0, data: action === 'readDir' ? directories[path] ?? [] : data[action] })
  })
  return { directories, data, calls }
}

afterEach(() => { vi.unstubAllGlobals() })

it.each(['https://a/assets/x', '/outside/assets/x', 'assets//file', 'assets/..', 'assets/%2e%2e/x',
  'assets/a%2fb', 'assets/a%5Cb', 'assets/a%00', 'assets/%252e%252e/x', 'assets/file?box=',
  qualified + '&box=' + notebook, 'assets/file?BOX=' + notebook])('rejects unsafe or ambiguous %s', raw => {
  expect(reference(raw)).toBeUndefined()
})

it('reads only verified ancestors once per batch and preserves full IDs and spaces', async () => {
  const { directories, calls } = host()
  const targets = [encoded, path, encoded, 'assets/sub/missing'].map(raw => reference(raw)!)
  expect(await managedFiles(targets, signal)).toEqual([{ path, updated: 22000 }])
  expect(calls.map(call => call[1])).toEqual(['/data', '/data/assets', '/data/assets/sub'])
  directories['/data/assets/sub'].push(entry(name.replace(' ', '%20')))
  expect(await managedFiles([targets[0]], signal)).toEqual([])
  directories['/data/assets'][0].isSymlink = true
  calls.length = 0
  expect(await managedFiles(targets, signal)).toEqual([])
  expect(calls).toHaveLength(2)
})

it('verifies the qualified destination and refuses local, deferred or encrypted lookalikes', async () => {
  const { data, calls } = host()
  const check = () => managedFiles([reference(qualified)!], signal, notebook)
  expect(await check()).toEqual([{ path, updated: 22000 }])
  expect(calls.at(-1)).toEqual(['resolveAssetPath', path + '?box=' + notebook])
  data.resolveAssetPath = 'C:/Test/data/' + notebook + '/' + path
  expect(await check()).toEqual([])
  calls.length = 0
  data.statAsset.downloaded = false
  expect(await check()).toEqual([])
  expect(calls.at(-1)?.[0]).toBe('statAsset')
  data.lsNotebooks.notebooks[0].encrypted = true
  expect(await check()).toEqual([])
  expect(calls.at(-1)?.[0]).toBe('lsNotebooks')
})

it('uses native menu targets, ignores external links and drops superseded and unloaded requests', async () => {
  const { directories } = host()
  const on = vi.fn(), off = vi.fn(), notify = vi.fn(), open = vi.fn(async () => true)
  const stop = editorMenus({ on, off, once: vi.fn(), emit: vi.fn() }, open, notify, 'iconSyAssetHub')
  const addItem = vi.fn()
  const img = { getAttribute: (key: string) => key === 'data-src' ? encoded : null }
  const element = { querySelector: () => img, getAttribute: vi.fn(() => 'https://example.org') }
  const detail = { menu: { addItem }, protyle: { notebookId: notebook, block: { rootID: root } }, element }
  on.mock.calls[1][1]({ detail })
  expect(addItem).not.toHaveBeenCalled()
  element.getAttribute.mockReturnValue(path)
  for (const [, handler] of on.mock.calls) handler({ detail })
  expect(addItem.mock.calls.map(([item]) => item.icon)).toEqual(['iconSyAssetHub', 'iconSyAssetHub'])
  expect(element.getAttribute).toHaveBeenCalledWith('data-href')
  const [image, link] = addItem.mock.calls.map(([item]) => item.submenu)
  await Promise.all([image[2].click(), link[1].click()])
  await image[0].click()
  await link[2].click()
  directories['/data/' + notebook] = [entry('assets', true)]
  directories['/data/' + notebook + '/assets'] = [entry('sub', true)]
  directories['/data/' + notebook + '/assets/sub'] = [entry('unrelated.png')]
  await link[0].click()
  directories['/data/' + notebook + '/assets/sub'].push(entry(name))
  await link[0].click()
  const pending = image[0].click()
  stop()
  await pending
  expect(open.mock.calls).toEqual(['properties', 'locate', 'check', 'locate'].map(action =>
    [expect.objectContaining({ action, file: { path, updated: 22000 } })]))
  expect(notify).toHaveBeenCalledTimes(1)
  expect(off.mock.calls).toEqual(on.mock.calls)
})

it('only starts current-file checks explicitly, preserving active work and ignoring superseded actions', () => {
  const start = vi.fn(), notify = vi.fn()
  const getSnapshot = vi.fn(() => ({ status: 'idle' }))
  const usage = { start, getSnapshot } as unknown as UsageService
  const file = { path }
  const paths = ['assets/other', path]
  for (const action of ['locate', 'properties', 'check'] as const) {
    checkRequested({ action, file, signal }, usage, paths, false, notify)
  }
  getSnapshot.mockReturnValue({ status: 'running' })
  checkRequested({ action: 'check', file, signal }, usage, paths, false, notify)
  checkRequested({ action: 'check', file, signal: AbortSignal.abort() }, usage, paths, false, notify)
  expect(start.mock.calls).toEqual([['current', [path], false, paths]])
  expect(notify).toHaveBeenCalledTimes(1)
})

it('replays the latest cold reveal and keeps arrivals across progressive snapshots without duplicates', () => {
  const inbox = tabInbox()
  const file = { path }
  inbox.send([file], { action: 'locate', file, signal })
  inbox.send([file], { action: 'properties', file, signal })
  const listener = vi.fn()
  const disconnect = inbox.connect(listener)
  expect(listener.mock.calls).toEqual([[[file], { action: 'properties', file, signal }]])
  disconnect()
  inbox.send([file])
  expect(listener).toHaveBeenCalledTimes(1)
  const files = workspaceFiles()
  const old = { path: 'assets/old' }
  files.merge([old], true)
  files.merge([file, old])
  const newer = { path: 'assets/new' }
  expect(files.merge([old, { path, updated: 1 }, newer], true)).toEqual([old, file, newer])
  expect(files.merge([file])).toEqual([old, file, newer])
})
