import { afterEach, expect, it, vi } from 'vitest'
import { catalog, groups, noFilters, results } from './assets'
import { canPreview, indexedDatabases, indexedLocations, inventory, metadata } from './workspace'

afterEach(() => vi.unstubAllGlobals())

const database = '20240528000000-abc1234'
const path = 'assets/20240528 cover.png'
const embedding = (block_id: string, root_id: string, id = database) => ({
  block_id, root_id, title: root_id, hpath: '/资料/' + root_id, box: 'box',
  markdown: `<div data-type="NodeAttributeView" data-av-id="${id}"></div>`,
})
const ok = (data: unknown) => Response.json({ code: 0, data })

it('keeps separate cells once per file and navigable embeddings across documents', async () => {
  const cell = { id: 'one', type: 'mAsset', mAsset: [{ content: path }, { content: encodeURI(path) }] }
  const requests: string[] = []
  vi.stubGlobal('fetch', async (route: string, options: RequestInit) => {
    const { id, stmt } = JSON.parse(String(options.body))
    if (route === '/api/query/sql' && stmt.includes("b.type = 'av'")) {
      return ok([embedding('a', '周报'), embedding('b', '周报'), embedding('c', '日志')])
    }
    requests.push(route + '/' + id)
    return ok({ av: { id, name: '书单', keyValues: [
      { key: { id: 'cover', type: 'mAsset', name: '封面' }, values: [cell, { ...cell, id: 'two' }] },
      { key: { id: 'other', type: 'rollup' }, values: [cell] },
    ] } })
  })
  const { items, partial } = await indexedDatabases(new AbortController().signal)
  expect(requests).toEqual(['/api/av/getAttributeView/' + database])
  expect(partial).toBe(false)
  const files = catalog([{ path }], [], items)
  expect(files[0].databases).toMatchObject([{ name: '书单', values: [
    { id: 'cover/one', field: '封面' }, { id: 'cover/two', field: '封面' },
  ] }])
  expect(files[0].documents.get('周报')?.map(block => block.block_id)).toEqual(['a', 'b'])
  expect(files[0].documents.size).toBe(2)
  const matches = results(files, '资料/日志', noFilters, 'label', true)
  expect(groups(matches, 'document', '资料/日志').map(group => group.key)).toEqual(['日志'])
})

it('preserves successful pages, ordinary locations and available databases on partial failures', async () => {
  const requested: string[] = []
  const broken = '20240528000000-abc1235'
  vi.stubGlobal('fetch', async (route: string, options: RequestInit) => {
    const { id, stmt } = JSON.parse(String(options.body))
    if (route === '/api/query/sql') {
      if (stmt.endsWith('OFFSET 64')) return Response.json({ code: -1 })
      if (stmt.includes('FROM assets')) return ok(Array(64).fill({ ...embedding('body', 'doc'), path, excerpt: '正文' }))
      return ok([embedding('av', 'doc'), embedding('bad', 'other', broken), embedding('x', 'other', '../x')])
    }
    requested.push(id)
    if (id === broken) return ok({ av: null })
    return ok({ av: { id, keyValues: [{ key: { id: 'key', type: 'mAsset' }, values: [
      { blockID: 'row', mAsset: [{ content: encodeURI(path) }] },
    ] }] } })
  })
  const { signal } = new AbortController()
  const index = await indexedLocations(signal)
  const db = await indexedDatabases(signal)
  expect(index.partial).toBe(true)
  expect(db.partial).toBe(true)
  expect(requested).toEqual([database, broken])
  const [file] = catalog([{ path }], index.items, db.items)
  expect(file.documents.get('doc')).toMatchObject([{ excerpt: '正文' }, { block_id: 'av' }])
  expect(catalog([{ path }, { path: encodeURI(path) }], [], db.items).every(file => !file.documents.size)).toBe(true)
})

it('limits in-flight database reads and stops scheduling after cancellation', async () => {
  const controller = new AbortController()
  const signals: RequestInit['signal'][] = []
  vi.stubGlobal('fetch', async (route: string, options: RequestInit) => {
    if (route === '/api/query/sql') return ok(Array.from({ length: 9 }, (_, i) =>
      embedding('block' + i, 'doc', '20240528000000-abc123' + i)))
    signals.push(options.signal)
    await Promise.resolve()
    controller.abort()
    return ok({ av: null })
  })
  await expect(indexedDatabases(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(signals).toEqual(Array(4).fill(controller.signal))
})

it('keeps readable folders when a subdirectory fails and skips unsafe entries', async () => {
  const paths: string[] = []
  vi.stubGlobal('fetch', async (route: string, options: RequestInit) => {
    expect(route).toBe('/api/file/readDir')
    const { path } = JSON.parse(String(options.body))
    paths.push(path)
    if (path === '/data/assets/broken') return Response.json({ code: 403 })
    const data = path === '/data/assets' ? [
      { name: 'shortcut', isDir: true, isSymlink: true },
      { name: '../outside', isDir: true },
      { name: 'broken', isDir: true },
      { name: '2026', isDir: true },
    ] : [{ name: 'aaa bbb.c', updated: 1234567890 }]
    return Response.json({ code: 0, data })
  })
  expect(await inventory(new AbortController().signal)).toEqual({
    partial: true,
    files: [{ path: 'assets/2026/aaa bbb.c', updated: 1234567890000 }],
  })
  expect(paths).toEqual(['/data/assets', '/data/assets/broken', '/data/assets/2026'])
})

it('publishes early immutable listings and retains breadth-first order across concurrent directory reads', async () => {
  const names = ['a', 'b', 'c', 'd', 'e']
  const snapshots: { path: string }[][] = []
  let outstanding = 0, peak = 0
  vi.stubGlobal('fetch', async (_route: string, options: RequestInit) => {
    const { path } = JSON.parse(String(options.body))
    if (path === '/data/assets') return ok([{ name: 'root' }, ...names.map(name => ({ name, isDir: true }))])
    peak = Math.max(peak, ++outstanding)
    await new Promise(resolve => setTimeout(resolve, path === '/data/assets/a' ? 5 : 0))
    outstanding--
    return ok([{ name: 'file' }])
  })
  const result = await inventory(new AbortController().signal, files => snapshots.push(files))
  expect(peak).toBe(4)
  expect(snapshots[0].map(file => file.path)).toEqual(['assets/root'])
  expect(result.files.map(file => file.path)).toEqual(['assets/root', ...names.map(name => 'assets/' + name + '/file')])
})

it('shows the preferred branch before unrelated archives and never shortcuts a symlink', async () => {
  const preferred = 'assets/2026/12/26'
  for (const isSymlink of [false, true]) {
    const paths: string[] = []
    const snapshots: string[][] = []
    vi.stubGlobal('fetch', async (_route: string, options: RequestInit) => {
      const { path } = JSON.parse(String(options.body))
      paths.push(path)
      if (path === '/data/assets') return ok([{ name: 'root' }, { name: 'archive', isDir: true }, { name: '2026', isDir: true }])
      if (path === '/data/assets/2026') return ok([{ name: '12', isDir: true, isSymlink }])
      if (path === '/data/assets/2026/12') return ok([{ name: '26', isDir: true }])
      return ok([{ name: 'file' }])
    })
    const { partial } = await inventory(new AbortController().signal,
      files => snapshots.push(files.map(file => file.path)), preferred)
    expect(partial).toBe(isSymlink)
    expect(paths.at(-1)).toBe('/data/assets/archive')
    if (isSymlink) expect(paths).not.toContain('/data/assets/2026/12')
    else expect(snapshots.at(-1)).toEqual(['assets/root', preferred + '/file'])
  }
})

it('rejects failed root reads and does not descend after cancellation', async () => {
  const request = new AbortController()
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ code: -1 })).mockImplementation(() => {
    request.abort()
    return ok([{ name: 'sub', isDir: true }])
  })
  vi.stubGlobal('fetch', fetch)
  await expect(inventory(request.signal)).rejects.toThrow()
  await expect(inventory(request.signal)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('does not preview files that are remote, unmeasured or too large', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ code: 0, data: { size: 1000, downloaded: false } }))
  const remote = await metadata({ path: 'assets/remote.png' }, new AbortController().signal)
  const files = catalog([remote, { path: 'assets/pending.jpg' },
    { path: 'assets/large.png', local: true, size: 10 * 1024 ** 2 },
    { path: 'assets/local.png', local: true, size: 1000 }], [])
  expect(files.filter(canPreview).map(file => file.name)).toEqual(['local.png'])
})
