import { afterEach, describe, expect, it, vi } from 'vitest'
import { UsageService } from './usage'
import { interpretBatch, requestPath } from './usageEvidence'
import { restoreObservations } from './usageCache'
import { setLocale } from './i18n'
import { checkDescription } from './observations'

const path = 'assets/子目录/a b.png'
const encoded = 'assets/%E5%AD%90%E7%9B%AE%E5%BD%95/a%20b.png'
const other = 'assets/other.jpg'
const ordinary = { id: 'box', name: '笔记', closed: true, encrypted: false }
const secret = { id: 'secret', name: '加密', closed: false, encrypted: true }
const books = new Map([ordinary, secret].map(book => [book.id, book]))
const link = {
  type: 'link', reference: encoded, oldPath: path, relinkable: true,
  notebook: 'box', rootID: 'doc', blockID: 'block', avID: '', valueID: '',
}
const item = { oldPath: encoded, ok: true, references: [link] }
function success(items: unknown[], extra = {}) {
  return { code: 0, data: { items, skippedNotebooks: ['secret', 'secret'], ...extra } }
}
function check(references: unknown[], extra = {}) {
  return interpretBatch([path], success([{ ...item, references }], extra), books, 1)[0]
}

describe('saved usage evidence', () => {
  it('localizes new diagnostics and preserves cached issues, status IDs and names', ({ onTestFinished }) => {
    const saved = check([link, null])
    const raw = JSON.stringify([{ ...saved, finding: { status: '未确定', time: 1 } }])
    setLocale('en')
    onTestFinished(() => setLocale('zh-CN'))
    const restored = restoreObservations(raw).get(path)!
    expect(restored).toMatchObject({ ...saved, historical: true, finding: { status: '未确定', time: 1 } })
    expect(checkDescription(restored)).toContain('Incomplete · References: ≥1')
    expect(checkDescription(check([null]))).toContain('No confirmed references yet')
    expect(checkDescription(check([]))).toContain('Complete · References: 0')
    expect(check([link, null])).toEqual({ ...saved, issues: ['Could not verify the type or target of some references.'] })
  })

  it('counts occurrences, accepts ordinary closed notebooks and excludes encrypted sources and metadata', () => {
    expect(requestPath(path)).toBe(encoded)
    const observation = check([
      link, link, { ...link, type: 'html', reference: '/' + encoded + '?page=1' },
      { ...link, type: 'title-image', reference: path + '#cover' },
      { ...link, type: 'annotation', reference: encoded + '/id' }, { ...link, type: 'attribute' },
      { ...link, notebook: 'secret' }, { type: 'ocr' }, { type: 'annotation-file' },
    ])
    expect(observation.notes.map(n => n.type)).toEqual(['link', 'link', 'html', 'title-image', 'annotation', 'attribute'])
    expect(observation).toMatchObject({ excluded: ['加密'], complete: true })
  })

  it('counts distinct values including rich text and unembedded cells, without treating row IDs as embeddings', () => {
    const cell = { ...link, avID: 'av', valueID: 'a', blockID: 'row' }
    const result = check([cell, cell, { ...cell, type: 'av-url', rootID: 'two' },
      { ...cell, type: 'av-asset', valueID: 'b', notebook: '', rootID: '' }])
    expect(result).toMatchObject({ complete: true, notes: [] })
    expect(result.values).toEqual([
      { avID: 'av', valueID: 'a', owners: [{ notebook: 'box', rootID: 'doc' }, { notebook: 'box', rootID: 'two' }] },
      { avID: 'av', valueID: 'b', owners: [] },
    ])
  })

  it('keeps confirmed locations despite independent coverage gaps', () => {
    const result = check([link, null, { ...link, type: 'unsupported' }, { ...link, avID: 'av' }], {
      unavailableAttributeViews: [{ avID: 'missing' }], skippedNotebooks: ['secret', 'unknown'],
    })
    expect(result.complete).toBe(false)
    expect(result.notes).toHaveLength(1)
    expect(result.issues.join()).toMatch(/missing/)
    expect(result.issues.join()).toMatch(/unknown/)
  })

  it('keeps each database embedding once per cell in first-seen order even for large repeated batches', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({
      ...link, type: 'av-asset', avID: 'av', valueID: 'cell', rootID: 'doc-' + i,
    }))
    const result = check([...rows, ...rows, { ...rows[0], valueID: 'other' }])
    expect(result.complete).toBe(true)
    expect(result.values).toHaveLength(2)
    expect(result.values[0].owners).toEqual(rows.map(({ rootID, notebook }) => ({ rootID, notebook })))
    expect(result.values[1].owners).toEqual([{ rootID: 'doc-0', notebook: 'box' }])
  })

  it('requires a successful, unambiguous target and a complete pass for zero', () => {
    expect(check([]).complete).toBe(true)
    for (const batch of [
      null, success([]), success([item, item]), success([{ ...item, ok: false }]),
      success([{ ...item, references: {} }]), { ...success([item]), code: -1 },
      success([{ ...item, oldPath: path }]), success([{ ...item, references: null }], { skippedNotebooks: {} }),
      success([{ ...item, references: [] }], { unavailableAttributeViews: false }),
    ]) {
      expect(interpretBatch([path], batch, books, 1)[0]).toMatchObject({ complete: false, notes: [] })
    }
    expect(interpretBatch([path], success([item]), undefined, 1)[0].complete).toBe(false)
  })

  it('does not reinterpret ambiguous paths, other roots or redirecting qualifiers', () => {
    const collision = interpretBatch([path], success([item]), books, 1, false, new Set([encoded, path]))
    expect(collision[0]).toMatchObject({ complete: false, notes: [] })
    for (const bad of ['assets/a%20b.png', 'assets/../data', 'assets/file?name', '/assets/foo']) {
      expect(requestPath(bad)).toBeUndefined()
    }
    for (const invalid of [
      { reference: 'local/' + encoded }, { oldPath: other }, { reference: encoded + '?%62ox=elsewhere' },
      { reference: 'assets/%2Fother' }, { relinkable: false }, { rootID: '' },
    ]) {
      expect(check([{ ...link, ...invalid }])).toMatchObject({ complete: false, notes: [] })
    }
  })
})

function host() {
  const storage = new Map<string, string>()
  const lookup = vi.fn(async (_paths: string[], _signal: AbortSignal): Promise<unknown> => success([item]))
  const workspace = vi.fn(async () => ({ workspaceDir: 'test' }))
  const notebooks = vi.fn(async (_signal: AbortSignal) => ({ notebooks: [...books.values()] }))
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: storage.set.bind(storage) })
  vi.stubGlobal('fetch', async (route: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    if (route === '/api/asset/findAssetReferences') return Response.json(await lookup(body.paths, init.signal!))
    if (route === '/api/system/getWorkspaceInfo') return Response.json({ code: 0, data: await workspace() })
    if (route === '/api/notebook/lsNotebooks') return Response.json({ code: 0, data: await notebooks(init.signal!) })
    if (route === '/api/file/readDir') return Response.json({ code: 0, data: [{ name: 'other.jpg' }, { isSymlink: true }] })
    throw new Error(route)
  })
  return { storage, lookup, workspace, notebooks }
}
afterEach(() => vi.unstubAllGlobals())

describe('plugin usage service', () => {
  it('excludes other operations and clears persisted evidence even if a conversion loses the reply', async () => {
    const { lookup, storage } = host()
    const service = new UsageService()
    const pending = service.start('current', [path])
    const work = vi.fn()
    expect(await service.withConversion(work)).toBe(false)
    await pending
    expect(service.getSnapshot().latest.has(path)).toBe(true)
    const converting = service.withConversion(async (_, touched) => {
      expect(service.getSnapshot().converting).toBe(true)
      expect(await service.withConversion(work)).toBe(false)
      await service.start('current', [other])
      await service.previewMigration()
      await service.migrationHistory()
      expect(service.getSnapshot().migration).toBeUndefined()
      expect(lookup).toHaveBeenCalledOnce()
      touched.add(path)
      throw new Error('lost reply')
    })
    await expect(converting).rejects.toThrow('lost reply')
    expect(service.getSnapshot()).toMatchObject({ converting: false, revision: 1 })
    expect(service.getSnapshot().latest.has(path)).toBe(false)
    expect([...storage.values()]).toEqual(['[]'])
    expect(work).not.toHaveBeenCalled()
    service.dispose()
    expect(await service.withConversion(work)).toBe(false)
  })

  it('reports discovery separately from the supported lookup count and makes a single fresh batch request', async () => {
    const { lookup } = host()
    const service = new UsageService()
    const phases: string[] = []
    const starts = new Set<number>()
    service.subscribe(() => {
      const { progress } = service.getSnapshot()
      if (!progress) return
      starts.add(progress.started)
      phases.push(progress.phase + ':' + progress.count)
    })
    await service.start('all', [path, other])
    expect(phases).toEqual(['inventory:0', 'notebooks:1', 'lookup:1'])
    expect(starts.size).toBe(1)
    expect(service.getSnapshot().progress).toBeUndefined()
    phases.length = 0
    await service.start('selected', [path, other, path, 'assets/a%20b.png'])
    expect(phases).toEqual(['notebooks:3', 'lookup:2'])
    expect(lookup.mock.calls.map(([paths]) => paths)).toEqual([[other], [encoded, other]])
    expect(service.getSnapshot().latest.get('assets/a%20b.png')?.complete).toBe(false)
    service.dispose()
  })

  it('loads notebook choices without a scan or a cached check', async () => {
    const { lookup } = host()
    const service = new UsageService()
    await service.refreshNotebooks(new AbortController().signal)
    expect(service.getSnapshot().notebooks).toEqual(books)
    expect(lookup).not.toHaveBeenCalled()
    service.dispose()
  })

  it('cancels during notebook loading without waiting for cache identity or scheduling a scan', async () => {
    const { lookup, workspace, notebooks } = host()
    workspace.mockImplementation(() => new Promise(() => {}))
    notebooks.mockImplementation(signal => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason))
    }))
    const service = new UsageService()
    const pending = service.start('current', [path])
    service.cancel()
    await pending
    expect(lookup).not.toHaveBeenCalled()
    expect(service.getSnapshot().status).toBe('canceled')
    expect(service.getSnapshot().progress).toBeUndefined()
    service.dispose()
  })

  it('keeps in-memory results after a storage write failure', async () => {
    host()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error() } })
    const service = new UsageService()
    await service.start('current', [path])
    expect(service.getSnapshot().memoryOnly).toBe(true)
    expect(service.getSnapshot().latest.get(path)?.notes).toHaveLength(1)
    service.dispose()
  })

  it('freezes distinct targets and refreshes all files independently of selection', async () => {
    const { lookup } = host()
    const service = new UsageService()
    const selected = [path, path]
    const pending = service.start('selected', selected)
    selected.push(other)
    await service.start('current', [other])
    await pending
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup.mock.calls[0][0]).toEqual([encoded])
    await service.start('all', selected)
    expect(lookup.mock.calls[1][0]).toEqual([other])
    expect(service.getSnapshot().issues.join()).toContain('资源列表不完整')
    service.dispose()
  })

  it('retains earlier findings separately after cancel, ignores late results and stops on disposal', async () => {
    const { lookup } = host()
    const service = new UsageService()
    await service.start('current', [path])
    let release!: (value: unknown) => void
    lookup.mockImplementation(() => new Promise(resolve => { release = resolve }))
    const pending = service.start('current', [path])
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
    service.cancel()
    expect(lookup.mock.calls[1][1].aborted).toBe(true)
    expect(service.getSnapshot().status).toBe('canceling')
    release(success([item]))
    await pending
    expect(service.getSnapshot().status).toBe('canceled')
    expect(service.getSnapshot().latest.get(path)).toMatchObject({ complete: false, notes: [] })
    expect(service.getSnapshot().previous.get(path)?.notes).toHaveLength(1)
    const final = service.start('current', [path])
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(3))
    const before = service.getSnapshot()
    service.dispose()
    expect(lookup.mock.calls[2][1].aborted).toBe(true)
    release(success([item]))
    await final
    await service.start('current', [path])
    expect(service.getSnapshot()).toBe(before)
  })

  it('restores compact scoped history after subset and failed checks', async () => {
    const { lookup, storage, workspace } = host()
    const first = new UsageService()
    await first.start('current', [path])
    lookup.mockResolvedValueOnce(success([{ oldPath: other, ok: true, references: null }]))
    await first.start('current', [other])
    lookup.mockRejectedValueOnce(new Error())
    await first.start('current', [path])
    expect(first.getSnapshot().latest.get(path)?.complete).toBe(false)
    expect([...storage.values()][0]).not.toContain('reference')
    first.dispose()
    const next = new UsageService()
    await vi.waitFor(() => expect(next.getSnapshot().latest.size).toBe(2))
    expect(next.getSnapshot().latest.get(path)).toMatchObject({ complete: true, historical: true })
    next.dispose()
    workspace.mockResolvedValueOnce({ workspaceDir: '' })
    const noIdentity = new UsageService()
    await vi.waitFor(() => expect(noIdentity.getSnapshot().memoryOnly).toBe(true))
    expect(noIdentity.getSnapshot().latest.size).toBe(0)
    noIdentity.dispose()
    expect(() => restoreObservations('[{"complete":true}]')).toThrow()
  })
})
