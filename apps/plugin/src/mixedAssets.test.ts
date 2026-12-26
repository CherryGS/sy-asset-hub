import { afterEach, expect, it, vi } from 'vitest'
import { catalog, groups, noFilters, results } from './assets'
import { candidates } from './candidates'
import { mixedAssets, forBrowsing } from './observations'
import { resourceLinks } from './resourceLinks'
import { UsageService } from './usage'
import { matchesUsage, noUsageFilters } from './usageFilters'
import { beginRead, observedFile } from './workspace'

const open = '20240101000000-abcdef1'
const closed = '20240101000000-abcdef2'
const encrypted = '20240101000000-abcdef3'
const doc = '20240101000000-abcdef4'
const db = '20240101000000-abcdef5'
const path = 'assets/sub/a b.jpg'
const body = 'assets/body.pdf'
const cover = 'assets/cover.jpg'
const standalone = 'assets/db.txt'
const present = 'assets/real.jpg'
const privateFile = 'assets/private.jpg'
const entry = (name: string, isDir = false) => ({ name, isDir, isSymlink: false })
const dir = (name: string) => entry(name, true)
const negative = { code: 1, msg: '', data: null }
const ok = (data: unknown) => ({ code: 0, data })

function host() {
  const cache = new Map<string, string>()
  const requests: string[] = []
  const directories: Record<string, unknown[]> = {
    '/data': [open, closed, encrypted, 'assets', 'storage'].map(dir),
    '/data/assets': [entry('real.jpg')],
    ['/data/' + closed]: [entry(doc + '.sy'), dir('assets')],
    ['/data/' + closed + '/assets']: [entry('private.jpg')],
    ['/data/' + open]: [],
    '/data/storage': [dir('av')],
    '/data/storage/av': [entry(db + '.json')],
  }
  const missing = vi.fn(() => [path])
  const zero = new Set<string>()
  const skipped: string[] = []
  const lookup = vi.fn(async (paths: string[]) => ok({
    skippedNotebooks: [encrypted, ...skipped],
    items: paths.map(oldPath => {
      const decoded = decodeURI(oldPath)
      const reference = { relinkable: true, oldPath: decoded, reference: oldPath + '?p=2#fragment' }
      const link = { ...reference, notebook: decoded === path ? open : closed, rootID: doc, blockID: 'block', type: 'link' }
      return { oldPath, ok: true, references: zero.has(decoded) || decoded === present ? []
        : decoded === standalone ? [{ ...reference, type: 'av-asset', avID: db, valueID: 'cell' }]
          : decoded === path ? [link, link] : [link] }
    }),
  }))
  const stat = vi.fn(async (_path: string, _signal: AbortSignal): Promise<unknown> => negative)
  const workspace = vi.fn(async () => ok({ workspaceDir: 'test' }))
  vi.stubGlobal('localStorage', { getItem: (key: string) => cache.get(key) ?? null, setItem: cache.set.bind(cache) })
  vi.stubGlobal('fetch', async (route: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body))
    const file = input.path
    requests.push(route + ':' + file)
    switch (route) {
      case '/api/system/getWorkspaceInfo': return Response.json(await workspace())
      case '/api/notebook/lsNotebooks': return Response.json(ok({ notebooks: [open, closed, encrypted].map(id => ({
        id, name: id, closed: id === closed, encrypted: id === encrypted,
      })) }))
      case '/api/file/readDir': return Response.json(ok(directories[file] ?? null))
      case '/api/file/getFile':
        if (file === '/data/' + closed + '/' + doc + '.sy') return Response.json({
          ID: doc, Type: 'NodeDocument', Properties: { title: 'Closed document', 'title-img': 'background-image: url("' + cover + '")' },
          Children: [
            { Type: 'NodeTextMark', TextMarkAHref: body }, { Type: 'NodeLinkDest', Data: privateFile },
            { Type: 'NodeText', Data: 'assets/text.jpg' },
          ],
        })
        if (file === '/data/storage/av/' + db + '.json') return Response.json({
          id: db, name: 'Standalone', keyValues: [{ values: [{ mAsset: [{ content: standalone }] }] }],
        })
        throw new Error()
      case '/api/asset/getMissingAssets':
        return Response.json(ok(missing().map(item => ({ item, blockIDs: ['one'] }))))
      case '/api/asset/findAssetReferences': return Response.json(await lookup(input.paths))
      case '/api/asset/statAsset': return Response.json(await stat(file, init.signal!))
      default: throw new Error(route)
    }
  })
  return { cache, requests, directories, missing, zero, lookup, stat, skipped, workspace }
}

afterEach(() => vi.unstubAllGlobals())

it('extracts supported structured fields and rejects private, unsafe and unrelated text', () => {
  const data = candidates()
  for (const item of ['assets/../bad', 'assets/%2Fbad', 'https://example.com/assets/foo', 'assets/a?%62ox=' + closed,
    'assets/a?box=bad', 'assets/a%2520b', 'text assets/foo']) data.add(item)
  data.document({ Type: 'NodeDocument', Children: [
    { Type: 'NodeLinkDest', Data: '/assets/sub/a%20b.jpg?x#y' },
    { Type: 'NodeText', Data: 'assets/plain' },
    { Type: 'NodeHTMLBlock', Data: '<video src="assets/a movie.mp4"></video>' },
  ] })
  data.database({ id: db, keyValues: [{ values: [{ url: { content: body + '#page' } }] }] }, db)
  expect(data.paths).toEqual(new Set([path, 'assets/a movie.mp4', body]))
  expect(data.invalid).toBeGreaterThan(0)
})

it('discovers only on demand, excludes private and encrypted files, and combines into one lookup', async () => {
  const h = host()
  const service = new UsageService()
  await service.refreshNotebooks(new AbortController().signal)
  await service.start('all', [])
  expect(h.missing).not.toHaveBeenCalled()
  h.lookup.mockClear()
  await service.start('combined', ['assets/not-a-target'])
  expect(h.lookup).toHaveBeenCalledTimes(1)
  expect(new Set(h.lookup.mock.calls[0][0])).toEqual(new Set([present, encodeURI(path), cover, body, standalone]))
  expect(h.requests.join()).not.toContain('/data/' + encrypted)
  expect(h.requests.join()).not.toContain('resolveAssetPath')
  const state = service.getSnapshot()
  expect(state.discovery).toEqual({ candidates: 4, missing: 4, unresolved: [], excluded: [encrypted] })
  expect(state.issues).toEqual([])
  expect(state.latest.get(path)?.notes).toHaveLength(2)
  expect(state.latest.get(standalone)?.values).toEqual([{ avID: db, valueID: 'cell', owners: [] }])
  expect(state.discoveredDocs?.get(doc)?.title).toBe('Closed document')
  expect(state.databaseNames?.get(db)).toBe('Standalone')
  expect(state.latest.get(present)).toMatchObject({ notes: [], complete: true })
  h.missing.mockReturnValue([])
  await service.start('quick', [])
  expect(service.getSnapshot().availability?.get(body)).toBe(state.availability?.get(body))
  expect(service.getSnapshot().issues).toEqual([])
  expect(service.getSnapshot().databaseNames?.get(db)).toBe('Standalone')
  expect(service.getSnapshot().discovery).toMatchObject({ candidates: 0, missing: 0, unresolved: [] })
  expect(h.lookup).toHaveBeenCalledTimes(1)
})

it('keeps prior evidence through partial listings, failed lookups, cancellation and cache restore', async () => {
  const h = host()
  const service = new UsageService()
  await service.start('quick', [])
  const old = service.getSnapshot().availability?.get(path)
  h.directories['/data/assets'].push(dir('unreadable'))
  h.missing.mockReturnValue([body, path])
  await service.start('quick', [])
  expect(service.getSnapshot().availability).toEqual(new Map([[path, old]]))
  expect(service.getSnapshot().discovery?.unresolved).toContain(body)
  h.lookup.mockRejectedValueOnce(new Error())
  await service.start('quick', [])
  expect(service.getSnapshot().previous.get(path)?.notes).toHaveLength(2)
  const pending = service.start('full', [])
  service.cancel()
  await pending
  expect(service.getSnapshot().status).toBe('canceled')
  service.dispose()
  const reopened = new UsageService()
  await vi.waitFor(() => expect(reopened.getSnapshot().availability?.get(path)).toEqual(old))
  expect(reopened.getSnapshot().latest.get(path)?.historical).toBe(true)
  reopened.noteFiles([observedFile({ path }, beginRead())])
  expect([...h.cache.values()][0]).not.toContain('finding')
  expect(reopened.getSnapshot().latest.get(path)?.notes).toHaveLength(2)
})

it.each(['current', 'selected', 'all', 'full', 'combined'] as const)('retires only after a complete zero in %s', async scope => {
  const h = host()
  const service = new UsageService()
  await service.start('quick', [])
  h.zero.add(path)
  h.missing.mockReturnValue([])
  h.skipped.push(closed)
  await service.start(scope, [path])
  expect(service.getSnapshot().availability?.get(path)).toMatchObject({ status: '缺失' })
  h.skipped.length = 0
  h.directories['/data/storage/av'].push(entry(open + '.json'))
  await service.start(scope, [path])
  const { availability, latest } = service.getSnapshot()
  expect(availability?.get(path)).toBe('retired')
  const real = catalog([{ path }], [])
  const pending = mixedAssets(real, availability, true).get(path)!
  expect(resourceLinks([pending], new Map([[path, pending]]), true)).toBeUndefined()
  expect(matchesUsage(pending, latest.get(path), 0, { ...noUsageFilters, status: '无引用' })).toBe(false)
  expect(mixedAssets(real, availability).has(path)).toBe(false)
  expect(JSON.parse([...h.cache.values()][0]).find((item: { path: string }) => item.path === path).finding).toBeUndefined()
})

it('uses read order for stale inventory, overlapping import, and scan recovery', async () => {
  const h = host()
  const service = new UsageService()
  const stale = observedFile({ path }, beginRead())
  service.noteFiles([stale])
  await service.start('quick', [])
  service.noteFiles([stale])
  expect(service.getSnapshot().availability?.get(path)).toMatchObject({ status: '缺失' })
  h.stat.mockImplementationOnce(async () => {
    service.noteFiles([observedFile({ path }, beginRead())])
    return negative
  })
  await service.start('quick', [])
  expect(service.getSnapshot().availability?.has(path)).toBe(false)
  await service.start('quick', [])
  const arrived = vi.fn()
  service.onRecovery(arrived)
  h.directories['/data/assets'].push(dir('sub'))
  h.directories['/data/assets/sub'] = [entry('a b.jpg')]
  await service.start('full', [])
  expect(arrived).toHaveBeenCalledWith([expect.objectContaining({ path })])
  expect(service.getSnapshot().availability?.has(path)).toBe(false)
})

it('keeps finished per-path checks on cancellation during verification', async () => {
  const h = host()
  const service = new UsageService()
  await service.start('quick', [])
  h.zero.add(path)
  h.missing.mockReturnValue([body, cover])
  h.stat.mockImplementation(async (file, signal) => {
    if (file === cover) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    return negative
  })
  const pending = service.start('full', [])
  await vi.waitFor(() => expect(h.stat).toHaveBeenCalledWith(cover, expect.any(AbortSignal)))
  service.cancel()
  await pending
  const state = service.getSnapshot()
  expect(state.status).toBe('canceled')
  expect(state.availability?.get(path)).toBe('retired')
  expect(state.availability?.get(body)).toMatchObject({ status: '缺失' })
  expect(state.availability?.has(cover)).toBe(false)
})

it('keeps unknown availability distinct and prevents partial editor copies', async () => {
  const h = host()
  h.stat.mockResolvedValue(ok({ downloaded: false }))
  const service = new UsageService()
  await service.start('quick', [])
  const { latest, availability } = service.getSnapshot()
  const rows = mixedAssets(catalog([{ path: present }, { path, size: 1 }], []), availability)
  const file = rows.get(path)!
  expect(file.unavailable).toBe('未确定')
  expect(file.size).toBeUndefined()
  expect(file.category).toBe('图片')
  expect(resourceLinks([...rows.values()], rows, true)).toBeUndefined()
  const filtered = results([...rows.values()], 'a b', { ...noFilters, availability: '未确定' }, 'label', true)
  expect(filtered).toEqual([file])
  expect(matchesUsage(file, latest.get(path), 0, { ...noUsageFilters, status: '有引用' })).toBe(true)
  expect(groups(filtered, 'folder', '')[0].children?.[0].key).toBe('assets/sub')
  expect(groups(forBrowsing(filtered, latest, new Map()), 'document', '')[0].key).toBe(doc)
})

it('does not revive a recovered file when workspace identity arrives late', async () => {
  const h = host()
  const initial = new UsageService()
  await initial.start('quick', [])
  initial.dispose()
  let resume!: () => void
  h.workspace.mockImplementationOnce(async () => {
    await new Promise<void>(resolve => { resume = resolve })
    return ok({ workspaceDir: 'test' })
  })
  const service = new UsageService()
  service.noteFiles([observedFile({ path }, beginRead())])
  resume()
  await vi.waitFor(() => expect(service.getSnapshot().latest.has(path)).toBe(true))
  expect(service.getSnapshot().availability?.has(path)).toBe(false)
  expect([...h.cache.values()][0]).not.toContain('finding')
})

it('rejects a literal encoded collision and skips symlinked database files', async () => {
  const h = host()
  h.directories['/data/assets'].push(dir('sub'))
  h.directories['/data/assets/sub'] = [entry('a%20b.jpg')]
  h.directories['/data/storage/av'] = [{ ...entry(db + '.json'), isSymlink: true }]
  const service = new UsageService()
  await service.start('full', [])
  expect(service.getSnapshot().availability?.has(path)).toBe(false)
  expect(service.getSnapshot().discovery?.unresolved).toContain(path)
  expect(h.requests.join()).not.toContain('/data/storage/av/' + db)
})
