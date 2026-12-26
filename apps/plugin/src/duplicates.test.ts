import { afterEach, expect, it, vi } from 'vitest'
import { checkDuplicates } from './duplicateCheck'
import { UsageService } from './usage'
import { workspaceFiles } from './useWorkspace'
import { beginRead, observedFile } from './workspace'

afterEach(() => vi.unstubAllGlobals())

const entry = (name: string, isDir = false, isSymlink = false) => ({ name, isDir, isSymlink, updated: 42 })
const ok = (data: unknown) => Response.json({ code: 0, data })
const run = () => checkDuplicates(new AbortController().signal, () => {})
function workspace(contents: Record<string, string>, options: {
  root?: boolean
  extra?: ReturnType<typeof entry>[]
  stat?: (path: string, pass: number) => object
  read?: (path: string) => Response | undefined
} = {}) {
  const stats = new Map<string, number>()
  const reads: string[] = []
  const calls: string[] = []
  vi.stubGlobal('fetch', async (route: string, request: RequestInit) => {
    const { path } = JSON.parse(String(request.body))
    calls.push(route)
    if (route === '/api/file/readDir') {
      if (path === '/data') return ok([entry('assets', true, options.root)])
      if (path === '/data/assets/broken') throw new Error()
      const prefix = path.slice(6) + '/'
      const names = Object.keys(contents).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
      return ok([...new Set(names.map(name => name.split('/')[0]))].map(name => entry(name, !names.includes(name)))
        .concat(path === '/data/assets' ? options.extra ?? [] : []))
    }
    if (route === '/api/asset/statAsset') {
      const pass = (stats.get(path) ?? 0) + 1
      stats.set(path, pass)
      return ok({ size: contents[path].length, updated: 42001, ...options.stat?.(path, pass) })
    }
    if (route === '/api/file/getFile') {
      reads.push(path)
      const value = contents[path.slice(6)]
      return options.read?.(path) ?? new Response(new ReadableStream({
        start(controller) {
          if (path.includes(' ')) for (const c of value) controller.enqueue(new TextEncoder().encode(c))
          else controller.enqueue(new TextEncoder().encode(value))
          controller.close()
        },
      }))
    }
    if (route === '/api/notebook/lsNotebooks') return ok({ notebooks: [] })
    if (route === '/api/asset/findAssetReferences') return ok({
      items: [{ oldPath: 'assets/a', ok: true, references: [] }], skippedNotebooks: [],
    })
    return Response.json({ code: -1 })
  })
  return { calls, reads, stats }
}

it('partitions same-size files across folders, extensions and arbitrary chunks, skipping unique sizes', async () => {
  const { reads } = workspace({
    'assets/a': 'abc', 'assets/b': 'abd', 'assets/c.txt': 'abd', 'assets/new folder/a b.jpg': 'abc',
    'assets/empty': '', 'assets/e': '', 'assets/unique': 'x',
  })
  const { report } = await run()
  expect(report.gaps).toEqual([])
  expect(report.groups.map(group => group.map(file => file.path))).toEqual([
    ['assets/a', 'assets/new folder/a b.jpg'], ['assets/b', 'assets/c.txt'], ['assets/empty', 'assets/e'],
  ])
  expect(reads).toContain('/data/assets/new folder/a b.jpg')
  expect(reads).not.toContain('/data/assets/unique')
})

it('compares actual decoded bytes for compressed files and checks both stream lengths', async () => {
  const headers = { 'Content-Encoding': 'gzip', 'Content-Length': '36' }
  const value = 'test data A'
  for (const content of [value, value.slice(1), value + 'B']) {
    workspace({ 'assets/a': value, 'assets/b': value }, {
      read: path => path.endsWith('/a') ? new Response(content, { headers }) : undefined,
    })
    const { report } = await run()
    expect(report.groups).toHaveLength(content === value ? 1 : 0)
    expect(report.gaps).toHaveLength(content === value ? 0 : 1)
  }
})

it('compares streamed candidates across unequal chunk boundaries, including differences at the end', async () => {
  const value = 'a'.repeat(360000)
  workspace({ 'assets/one': value, 'assets/two': value, 'assets/three': value.slice(1) + 'b' }, {
    read: path => path.endsWith('/one') ? new Response(new ReadableStream({
      start(controller) {
        const bytes = new TextEncoder().encode(value)
        controller.enqueue(bytes.subarray(0, 7))
        controller.enqueue(bytes.subarray(7))
        controller.close()
      },
    })) : undefined,
  })
  const { report } = await run()
  expect(report.gaps).toEqual([])
  expect(report.groups.map(group => group.map(file => file.path))).toEqual([['assets/one', 'assets/two']])
})

it('reads each small file once in a crowded same-size bucket without decoding binary contents as text', async () => {
  const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['assets/' + i, 'x']))
  const { reads } = workspace(files, {
    read: path => new Response(Uint8Array.of(160 + Number(path.split('/').at(-1)) % 39)),
  })
  const { report } = await run()
  expect(reads).toHaveLength(40)
  expect(report.groups.map(group => group.map(file => file.path))).toEqual([['assets/0', 'assets/39']])
})

it('refuses an unsafe root and isolates bad directories, paths, cloud files and unknown sizes', async () => {
  const { calls } = workspace({ 'assets/a': 'a' }, { root: true })
  expect((await run()).report.gaps).toHaveLength(1)
  expect(calls).toEqual(['/api/file/readDir'])
  const { reads, stats } = workspace({
    'assets/a': 'a', 'assets/b': 'a', 'assets/cloud': 'a', 'assets/unknown': 'a', 'assets/a%20b': 'a',
  }, {
    extra: [entry('broken', true), entry('link', true, true), entry('../unsafe'), entry('dup'), entry('dup')],
    stat: path => path.endsWith('cloud') ? { downloaded: false } : path.endsWith('unknown') ? { size: -1 } : {},
  })
  const { report } = await run()
  expect(report.groups).toHaveLength(1)
  expect(report.gaps).toHaveLength(8)
  expect(stats.size).toBe(4)
  expect(reads).toEqual(['/data/assets/a', '/data/assets/b'])
})

it('rejects HTTP 202 even for exact-length JSON, bad streams and same-second stat changes hidden by readDir', async () => {
  const json = '{"code":-1}'
  workspace(Object.fromEntries(['short', 'long', '202', 'bad', 'changed', 'a', 'b'].map(name => ['assets/' + name, json])), {
    read: path => {
      if (path.endsWith('short')) return new Response(json.slice(1))
      if (path.endsWith('long')) return new Response(json + ' ')
      if (path.endsWith('202')) return Response.json({ code: -1 }, { status: 202 })
      if (path.endsWith('bad')) return new Response(new ReadableStream({ start(c) { c.error(new Error()) } }))
    },
    stat: (path, pass) => path.endsWith('changed') && pass > 1 ? { updated: 42002 } : {},
  })
  const { report } = await run()
  expect(report.gaps).toHaveLength(5)
  expect(report.groups.map(group => group.map(file => file.path))).toEqual([['assets/a', 'assets/b']])
})

it('shares cancellation, retains confirmed groups and prior usage, and never schedules remaining files', async () => {
  const cancel = vi.fn()
  let started!: () => void
  const pending = new Promise<void>(resolve => { started = resolve })
  const { calls, reads } = workspace({ 'assets/a': 'x', 'assets/b': 'x', 'assets/c': 'x', 'assets/d': 'x' }, {
    read: path => {
      if (path.endsWith('/c')) return new Response(new ReadableStream({ pull() { started() }, cancel }))
    },
  })
  const service = new UsageService()
  await service.start('current', ['assets/a'])
  const latest = service.getSnapshot().latest
  expect(latest.get('assets/a')).toMatchObject({ historical: false, complete: true })
  const scan = service.start('duplicates', [])
  await pending
  await service.start('selected', ['assets/b'])
  service.cancel()
  await scan
  expect(cancel).toHaveBeenCalled()
  expect(reads).not.toContain('/data/assets/d')
  expect(calls.filter(route => route.endsWith('findAssetReferences'))).toHaveLength(1)
  expect(service.getSnapshot().latest).toBe(latest)
  const previous = service.getSnapshot().duplicates
  expect(previous?.groups[0].map(file => file.path)).toEqual(['assets/a', 'assets/b'])
  expect(previous?.canceled).toBe(true)
  workspace({ 'assets/a': 'x', 'assets/b': 'y' })
  const later = service.start('duplicates', [])
  expect(service.getSnapshot().duplicates).toBe(previous)
  await later
  const report = service.getSnapshot().duplicates
  expect(report).toMatchObject({ canceled: false, groups: [], gaps: [] })
  await service.start('current', ['assets/a'])
  expect(service.getSnapshot().duplicates).toBe(report)
  service.dispose()
})

it('publishes new paths through inventory arrivals without replacing a newer targeted read', async () => {
  workspace({ 'assets/a': 'x', 'assets/b': 'x' })
  const service = new UsageService()
  const listing = workspaceFiles()
  const incoming = vi.fn()
  service.onRecovery(incoming)
  await service.start('duplicates', [])
  const recent = observedFile({ path: 'assets/a', updated: 43000 }, beginRead())
  listing.merge([recent])
  expect(listing.merge(incoming.mock.calls[0][0])).toMatchObject([recent, { path: 'assets/b', size: 1 }])
  service.dispose()
})

it('bounds metadata requests and rejects late completions after unload', async () => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', async (route: string, request: RequestInit) => {
    if (route === '/api/file/readDir') return ok(JSON.parse(String(request.body)).path === '/data'
      ? [entry('assets', true)] : Array.from({ length: 10 }, (_, i) => entry(String(i))))
    if (route !== '/api/asset/statAsset') return Response.json({ code: -1 })
    signals.push(request.signal!)
    await pending
    return ok({ size: 1, updated: 42001 })
  })
  const service = new UsageService()
  const scan = service.start('duplicates', [])
  await vi.waitFor(() => expect(signals).toHaveLength(4))
  service.dispose()
  release()
  await scan
  expect(signals).toHaveLength(4)
  expect(signals.every(signal => signal.aborted)).toBe(true)
  expect(service.getSnapshot().duplicates).toBeUndefined()
})
