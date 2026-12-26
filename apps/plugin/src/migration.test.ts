import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocale } from './i18n'
import { executeMigration, previewMigration } from './migration'
import { history, openBatch, prepareRebuild, readReport } from './migrationHistory'
import { defaults, propose, selection } from './migrationRules'
import { UsageService } from './usage'

const name = 'first draft.v2-20240229235959-abc1234.png'
const other = '20240101000000-abcdefg'
const path = 'assets/' + name
const target = 'assets/2024/02/' + name
const source = '/data/' + path
const destination = '/data/' + target
const ordinary = { id: 'book', name: 'Ordinary', closed: true, encrypted: false }
const secret = { ...ordinary, id: 'secret', name: 'Secret', encrypted: true }
const notes = [
  { type: 'title-image', notebook: 'book', rootID: 'doc', blockID: '' },
  { type: 'link', notebook: 'book', rootID: 'doc', blockID: 'p' },
  { type: 'link', notebook: 'book', rootID: 'doc', blockID: 'p' },
  { type: 'av-asset', avID: 'a', valueID: 'cell' },
]
const selected = new Set([path])
const ok = (data: unknown) => Response.json({ code: 0, data })
const abort = () => new AbortController()

// Simulate workspace API boundaries including non-atomic writes and lost
// replies. Track empty folders separately from paths implied by files.
function host() {
  const files = new Map([[source, 'ABC'], ['/data/assets/' + other, 'X'], ['/data/assets/2020/' + name, 'nested']])
  const folders = new Set<string>()
  const links = new Set<string>()
  const mutations: string[] = []
  const reads: string[] = []
  const scans: string[][] = []
  const unreadable = new Set<string>()
  const streams = { active: 0, peak: 0 }
  const visits = { progress: 0, originals: 0 }
  const config = {
    sourcePath: path, workspaceDir: 'Z:/workspace', updated: 1000, references: notes, applied: false, occupied: false,
    missing: false, skipped: ['secret'], dryRunFlag: true, wrongCopy: false, wrongCell: false, lostReply: false,
    onStat: (_path: string): object => ({}),
    afterCopy: (_path: string) => {}, afterApply: () => {}, afterMove: () => {}, onRead: (_path: string) => {},
    afterRename: (_path: string, _target: string): void | Promise<void> => {},
    afterFolder: (_backup: string): void | Promise<void> => {}, afterRecord: (_phase: string) => {},
  }
  const stored = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: stored })
  function item(encoded: string, newPath = '') {
    const oldPath = decodeURI(encoded)
    const present = oldPath === (config.applied ? target : config.sourcePath) || (config.occupied && oldPath === target)
    const references = present ? config.references.map(ref => ({
      ...ref, valueID: ref.valueID && config.applied && config.wrongCell ? 'changed' : ref.valueID,
      oldPath, relinkable: true, reference: ref.avID ? oldPath : encoded + '?page=1#loc',
    })) : []
    return { oldPath: encoded, newPath, ok: true, references, updated: 2 }
  }
  vi.stubGlobal('fetch', async (route: string, init: RequestInit) => {
    const form = init.body instanceof FormData ? init.body : undefined
    const body = form ? {} : JSON.parse(String(init.body))
    const file = body.path
    reads.push(route + ':' + (file ?? ''))
    switch (route.split('/').at(-1)) {
      case 'getWorkspaceInfo': return ok({ workspaceDir: config.workspaceDir, siyuanVer: '3.9.1' })
      case 'lsNotebooks': return ok({ notebooks: [ordinary, secret] })
      case 'readDir': {
        if (unreadable.has(file)) throw new Error('unreadable')
        const prefix = file === '/' ? '/' : file + '/'
        const names = new Map<string, boolean>()
        for (const key of folders) {
          if (key.startsWith(prefix)) names.set(key.slice(prefix.length).split('/')[0], true)
        }
        for (const key of files.keys()) {
          if (!key.startsWith(prefix)) continue
          const parts = key.slice(prefix.length).split('/')
          names.set(parts[0], parts.length > 1)
        }
        if (prefix.includes('/progress/')) visits.progress += names.size
        if (prefix.includes('/originals/')) visits.originals += names.size
        return ok([...names].map(([name, isDir]) => ({
          name, isDir, isSymlink: links.has(prefix + name), updated: 1,
        })))
      }
      case 'statAsset': {
        const content = files.get('/data/' + file)
        return content == null ? Response.json({ code: 1, msg: '', data: null })
          : ok({ created: 1000, updated: config.updated, size: content.length, ...config.onStat(file) })
      }
      case 'findAssetReferences':
        scans.push(body.paths)
        return ok({ skippedNotebooks: config.skipped, items: config.missing ? [] : body.paths.map((p: string) => item(p)) })
      case 'getFile': {
        config.onRead(file)
        const content = files.get(file)
        if (content == null) return new Response(null, { status: 404 })
        streams.peak = Math.max(streams.peak, ++streams.active)
        return new Response(new ReadableStream({
          start(controller) { controller.enqueue(new TextEncoder().encode(content)) },
          pull(controller) { streams.active--; controller.close() },
          cancel() { streams.active-- },
        }, { highWaterMark: 0 }))
      }
      case 'putFile': {
        const path = String(form!.get('path'))
        if (files.has(path)) throw new Error('overwritten')
        mutations.push(path)
        files.set(path, await (form!.get('file') as Blob).text())
        if (path.endsWith('.json')) config.afterRecord(JSON.parse(files.get(path)!).phase)
        return ok(null)
      }
      case 'workspaceCopyFiles': {
        mutations.push('copy')
        const original = body.srcs[0]
        const bytes = files.get(original)
        if (bytes == null) throw new Error('no source')
        files.set(body.destDir + '/' + original.split('/').at(-1), config.wrongCopy ? 'ABC'.toLowerCase() : bytes)
        config.afterCopy(original)
        return ok(null)
      }
      case 'renameFile': {
        if (folders.has(file)) {
          if (folders.has(body.newPath) || files.has(body.newPath)) throw new Error('conflict')
          mutations.push(body.newPath)
          folders.delete(file)
          folders.add(body.newPath)
          for (const [key, value] of files) {
            if (!key.startsWith(file + '/')) continue
            files.set(body.newPath + key.slice(file.length), value)
            files.delete(key)
          }
          await config.afterFolder(body.newPath)
          return ok(null)
        }
        if (!files.has(file) || files.has(body.newPath)) throw new Error('conflict')
        mutations.push(body.newPath)
        files.set(body.newPath, files.get(file)!)
        files.delete(file)
        if (file === source) config.afterMove()
        await config.afterRename(file, body.newPath)
        return ok(null)
      }
      case 'relinkAsset': {
        const items = body.mappings.map((m: { oldPath: string; newPath: string }) => item(m.oldPath, m.newPath))
        mutations.push(body.dryRun ? 'dry' : 'apply')
        if (!body.dryRun) {
          config.applied = true
          config.afterApply()
          if (config.lostReply) throw new Error('lost')
        }
        return ok({ items, dryRun: body.dryRun && config.dryRunFlag, skippedNotebooks: config.skipped,
          historyPath: body.dryRun ? '' : 'history/fixture' })
      }
      default: throw new Error(route)
    }
  })
  return { files, folders, links, mutations, config, stored, visits, streams, reads, scans, unreadable }
}

async function batch(count: number) {
  const state = host()
  const paths = Array.from({ length: count }, (_, i) => 'assets/batch-' + i + '-20261226010101-abc1234.txt')
  for (const file of paths) state.files.set('/data/' + file, file)
  const review = await previewMigration(abort().signal)
  return { ...state, paths, review }
}
afterEach(() => vi.unstubAllGlobals())

describe('local migration reports', () => {
  const signal = abort().signal

  async function fixture() {
    const state = host()
    const review = await previewMigration(signal)
    const id = review.backup.split('/').at(-1)!
    const entry = { workspace: review.workspace, id }
    const report = review.backup + '/report.md'
    const manifest = review.backup + '/manifest.json'
    const progress = review.backup + '/progress/'
    const run = () => executeMigration(review, selected, signal)
    return { ...state, run, review, entry, report, manifest, progress }
  }

  it('publishes confirmed snapshots and lists history without reading progress', async () => {
    const { run, entry, files, reads, report, manifest, progress } = await fixture()
    expect(await history(signal)).toEqual({ entries: [], skipped: 0 })
    expect((await run()).publication).toEqual({ available: true })
    expect(JSON.parse(files.get(manifest)!).environment).toMatchObject({
      plugin: expect.stringMatching(/^\d+\./), kernel: '3.9.1', read: 'api', scope: 'root', cleanup: false,
    })
    expect(JSON.parse(files.get(progress + '00000001.json')!).rows[0].status).toBe('stopped')
    const text = await readReport(entry, signal)
    expect(text).toBe(files.get(report))
    for (const fact of ['自动生成', '已迁移并备份 1 / 1', '改写前内容比对 · 通过', '备份前内容比对 · 通过',
      '改写后引用复核 · 通过', 'Z:/workspace/history/fixture', 'Z:/workspace' + source, '直接引用 4', 'UTC']) expect(text).toContain(fact)
    expect(text).not.toContain('冲突')
    expect(text).not.toContain('?page=')
    reads.length = 0
    expect(await history(signal)).toMatchObject({ entries: [{ ...entry, count: 1, bytes: 3, available: true }] })
    expect(reads.some(read => read.includes('progress'))).toBe(false)
    await expect(prepareRebuild(entry, signal)).rejects.toThrow()
    await expect(openBatch(entry, signal)).rejects.toThrow()
  })

  it('keeps diagnostic codes and saved reports intact across locale changes', async () => {
    setLocale('en')
    try {
      const { run, files, report, config, entry } = await fixture()
      config.wrongCopy = true
      const result = await run()
      expect(result.rows[0].checks.content?.result).toBe('mismatch')
      const text = files.get(report)!
      expect(text).toContain('Content comparison before rewriting · Content mismatch')
      expect(text).toContain('Direct references before migration: 4')
      setLocale('zh-CN')
      expect(await readReport(entry, signal)).toEqual(text)
      files.delete(report)
      const rebuilt = await prepareRebuild(entry, signal)
      expect(rebuilt.complete).toBe(true)
      await rebuilt.publish(signal)
      expect(files.get(report)).toContain('改写前内容比对 · 内容不符')
    } finally {
      setLocale('zh-CN')
    }
  })

  it.each(['copy', 'reply', 'stop', 'end'])('reports available diagnostics for %s', async problem => {
    const { config, files, review, report, entry } = await fixture()
    const stop = abort()
    config.wrongCopy = problem === 'copy'
    config.lostReply = problem === 'reply'
    if (problem === 'stop') config.afterApply = () => stop.abort()
    if (problem === 'end') config.afterRecord = phase => { if (phase === 'end') throw new Error('private-token') }
    const result = await executeMigration(review, selected, stop.signal, undefined, signal)
    if (problem === 'end') {
      expect(result.publication?.available).toBe(false)
      expect(files.has(report)).toBe(false)
      expect((await prepareRebuild(entry, signal)).complete).toBe(true)
    } else {
      const text = files.get(report)!
      expect(text).toContain(problem === 'copy' ? '改写前内容比对 · 内容不符'
        : problem === 'reply' ? '改写响应 · 结果未知' : '已记录停止请求')
      expect(text).not.toContain('lost')
    }
  })

  it.each(['occupied', 'temp', 'final', 'race', 'unload'])('keeps migration results on report %s', async problem => {
    const { config, files, review, report, mutations } = await fixture()
    const lifetime = abort()
    if (problem === 'occupied') config.afterRecord = phase => { if (phase === 'end') files.set(report, 'old') }
    config.onRead = file => {
      if (file.endsWith('.tmp')) {
        if (problem === 'temp') files.set(file, 'corrupt')
        if (problem === 'race') files.set(report, 'old')
        if (problem === 'unload') lifetime.abort()
      }
      if (file === report && problem === 'final') files.set(file, 'corrupt')
    }
    const result = await executeMigration(review, selected, signal, undefined, lifetime.signal)
    expect(result.rows[0].status).toBe('done')
    expect(result.issue).toBeUndefined()
    expect(result.publication?.available).toBe(false)
    if (problem !== 'occupied') expect(result.publication?.warning).toContain('.tmp')
    if (problem === 'race' || problem === 'occupied') expect(files.get(report)).toBe('old')
    if (problem !== 'final') expect(mutations).not.toContain(report)
  })

  it('rejects changed listings, foreign workspaces, unsafe aliases, links and traversal', async () => {
    const { run, files, report, manifest, entry, links, progress, mutations, config } = await fixture()
    await run()
    files.delete(report)
    mutations.length = 0
    const draft = await prepareRebuild(entry, signal)
    files.set(progress + '00000007.json', '{}')
    expect((await draft.publish(signal)).available).toBe(false)
    const original = files.get(manifest)!
    files.set(manifest, original.replace('Z:/workspace', 'C:/foreign'))
    expect(await history(signal)).toEqual({ entries: [], skipped: 1 })
    files.set(manifest, original)
    links.add(manifest)
    expect((await history(signal)).entries).toHaveLength(0)
    links.clear()
    files.set(report.replace('report.md', '%72eport.md'), 'unsafe')
    await expect(prepareRebuild(entry, signal)).rejects.toThrow()
    await expect(readReport({ ...entry, id: '../outside' }, signal)).rejects.toThrow()
    config.workspaceDir = 'Z:/other'
    await expect(readReport(entry, signal)).rejects.toThrow()
    expect(mutations).toEqual([])
  })

  it('handles legacy daily paths, globally ordered pages and grouped results without replay', async () => {
    const { run, files, report, manifest, entry, progress, mutations } = await fixture()
    await run()
    files.delete(report)
    const plan = JSON.parse(files.get(manifest)!)
    delete plan.environment
    plan.mappings[0].target = destination.replace('/02/', '/02/29/')
    files.set(manifest, JSON.stringify(plan))
    for (const [key, value] of files) {
      if (!key.startsWith(progress) || !/^\d{8}\.json$/.test(key.slice(progress.length))) continue
      const data = JSON.parse(value)
      delete data.checks
      for (const row of data.rows ?? []) delete row.checks
      if (data.result) {
        delete data.result.checks
        data.results = [data.result]
        delete data.result
      }
      files.delete(key)
      files.set(progress + (key.endsWith('1.json') ? '0002/' : '0001/') + key.slice(-13), JSON.stringify(data))
    }
    const before = new Map(files)
    mutations.length = 0
    const draft = await prepareRebuild(entry, signal)
    expect(draft.complete).toBe(true)
    expect(await draft.publish(signal)).toEqual({ available: true })
    const text = files.get(report)!
    expect(text).toContain('历史重建快照')
    expect(text).toContain('按日目录')
    expect(text).toContain('已迁移并备份 1 / 1')
    expect(text.indexOf('0002/00000001')).toBeLessThan(text.indexOf('0001/00000002'))
    expect(mutations).toHaveLength(2)
    for (const [path, value] of before) expect(files.get(path)).toBe(value)
  })

  it('shows the last confirmed checks, warns before rebuilding and serializes publication', async () => {
    const { run, files, report, progress, mutations, config } = await fixture()
    await run()
    files.delete(report)
    for (const key of files.keys()) if (key.startsWith(progress) && !/[12]\.json$/.test(key)) files.delete(key)
    mutations.length = 0
    const usage = new UsageService()
    await usage.migrationHistory()
    const state = usage.getSnapshot().migration
    if (state?.phase !== 'history') throw new Error()
    const entry = state.history.entries[0]
    await usage.reportAction(state, entry, 'rebuild')
    const pending = usage.getSnapshot().migration
    if (pending?.phase !== 'history' || !pending.confirm) throw new Error()
    expect(mutations).toEqual([])
    config.onRead = file => { if (file.endsWith('.tmp')) usage.closeMigration() }
    const publish = usage.reportAction(pending, entry, 'confirm')
    await usage.reportAction(pending, entry, 'confirm')
    await usage.previewMigration()
    await publish
    expect(mutations).toHaveLength(2)
    const text = files.get(report)!
    expect(text).toContain('改写前内容比对 · 通过')
    expect(text).toContain('准备记录不能证明已提交')
    expect(text).not.toContain('改写后引用复核 · 通过')
    const rebuilt = usage.getSnapshot().migration
    if (rebuilt?.phase !== 'history') throw new Error()
    expect(rebuilt.history.entries[0].available).toBe(true)
    files.set(report, '<script>inert</script>')
    await usage.reportAction(rebuilt, entry, 'read')
    expect(usage.getSnapshot().migration).toMatchObject({ viewer: { text: '<script>inert</script>' } })
    usage.dispose()
  })

  it('flags truncated, duplicate, conflicting and unsupported events without reporting arbitrary strings', async () => {
    const { run, files, report, progress, entry } = await fixture()
    await run()
    files.delete(report)
    files.set(progress + '00000001.json', '{')
    files.set(progress + '0001/00000002.json', '{}')
    files.set(progress + '00000003.json', JSON.stringify({ phase: 'unsafe secret' }))
    const key = progress + '00000005.json'
    const result = JSON.parse(files.get(key)!)
    result.result.status = 'failed'
    result.result.reason = 'unsafe secret'
    files.set(key, JSON.stringify(result))
    const draft = await prepareRebuild(entry, signal)
    expect(draft.complete).toBe(false)
    await draft.publish(signal)
    const text = files.get(report)!
    for (const item of ['截断', '重复', '冲突', '无法识别事件']) expect(text).toContain(item)
    expect(text).not.toContain('unsafe secret')
  })
})

describe('vacated folders', () => {
  const manual = '/data/assets/manual folder'
  const leaf = manual + '/old days'
  const nested = leaf.slice(6) + '/' + name
  async function setup() {
    const state = host()
    state.files.clear()
    state.config.sourcePath = nested
    state.files.set('/data/' + nested, 'nested')
    state.folders.add(leaf).add(manual)
    const review = await previewMigration(abort().signal, { path: nested })
    const stop = abort()
    const lifetime = abort()
    const run = (cleanup = true) => executeMigration(review, defaults(review.rows), stop.signal, undefined, lifetime.signal, cleanup)
    return { ...state, review, stop, lifetime, run, backup: review.backup + '/empty-folders/00000001' }
  }

  async function siblings() {
    const state = host()
    state.files.clear()
    const sources = Array.from({ length: 5 }, (_, i) => manual + '/leaf-' + i)
    state.folders.add(manual)
    for (const [i, folder] of sources.entries()) {
      state.folders.add(folder)
      state.files.set(folder + '/' + i + '-' + name, 'content')
    }
    const review = await previewMigration(abort().signal, 'recursive')
    const stop = abort(), lifetime = abort()
    const run = () => executeMigration(review, new Set(review.rows.map(row => row.path)), stop.signal, undefined, lifetime.signal, true)
    const records = () => state.mutations.filter(path => path.includes('/progress/')).map(path => JSON.parse(state.files.get(path)!))
    const backups = [...sources, manual].map((_, i) => review.backup + '/empty-folders/0000000' + (i + 1))
    return { ...state, sources, backups, stop, lifetime, run, records }
  }

  it.each(['complete', 'stop', 'unload'])('waits for four sibling moves before a tail and parent on %s', async action => {
    const { run, config, sources, backups, stop, lifetime, records, mutations } = await siblings()
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    config.afterFolder = path => path === backups[0] ? pending : undefined
    let finished = false
    const task = run().finally(() => { finished = true })
    await vi.waitFor(() => expect(mutations).toContain(backups[3]))
    expect(finished).toBe(false)
    expect(mutations.slice(-4)).toEqual(backups.slice(0, 4))
    const planned = sources.slice(0, 4).map((source, i) => ({ source, backup: backups[i] }))
    expect(records().at(-1)).toMatchObject({ phase: 'before-folder', folders: planned })
    if (action === 'stop') stop.abort()
    if (action === 'unload') lifetime.abort()
    release()
    const report = await task
    expect(report.rows.every(row => row.status === 'done')).toBe(true)
    if (action === 'unload') {
      expect(mutations.at(-1)).toBe(backups[3])
      return
    }
    expect(records().find(record => record.phase === 'folder-result')).toMatchObject({
      folders: planned.map(pair => ({ ...pair, status: 'moved' })),
    })
    expect(mutations.filter(path => backups.includes(path))).toEqual(action === 'stop' ? backups.slice(0, 4) : backups)
    if (action === 'complete') expect(report.cleanup?.folders.at(-1)?.source).toBe(manual)
  })

  it('recovers every safe arrival after stop while retaining both conflict and lost-reply paths', async () => {
    const { run, config, sources, backups, stop, records, files, folders } = await siblings()
    config.afterFolder = path => {
      const i = backups.indexOf(path)
      if (i < 0) return
      files.set(path + '/new', 'arrival')
      if (i === 0) throw new Error('lost')
      if (i === 1) folders.add(sources[i])
      if (i === 3) stop.abort()
    }
    const report = await run()
    expect(report.rows.every(row => row.status === 'done')).toBe(true)
    const details = sources.slice(0, 4).map((source, i) => ({
      source, backup: backups[i], status: i < 2 ? 'unknown' : 'restored', warning: expect.any(String),
    }))
    expect(report.cleanup?.folders).toEqual(details)
    expect(records().at(-2)).toMatchObject({ phase: 'folder-result', folders: details })
    expect(records().at(-1).cleanup).toEqual(report.cleanup)
    for (const [i, path] of backups.slice(0, 4).entries()) {
      expect(files.get((i < 2 ? path : sources[i]) + '/new')).toBe('arrival')
    }
    expect(folders.has(sources[4])).toBe(true)
  })

  it.each(['before-folder', 'folder-result'])('stops later groups on lost %s checkpoint', async phase => {
    const { run, config, backups, mutations } = await siblings()
    config.afterRecord = name => { if (name === phase) throw new Error('lost') }
    const report = await run()
    expect(report.cleanup?.warning).toBeTruthy()
    expect(report.cleanup?.folders.filter(folder => folder.warning)).toHaveLength(4)
    expect(mutations.filter(path => backups.includes(path))).toEqual(phase === 'before-folder' ? [] : backups.slice(0, 4))
  })

  it('records distinct parents deepest first, never moving the root or unrelated empties', async () => {
    const { files, folders, mutations } = await setup()
    folders.add('/data/assets/empty')
    files.set(leaf + '/' + other, 'second')
    files.set('/data/assets/unselected/' + other + '.md', 'unselected')
    files.set('/data/assets/failed/' + other + '.txt', 'failed')
    const review = await previewMigration(abort().signal, 'recursive')
    const chosen = new Set(review.rows.map(row => row.path).filter(path => !path.includes('unselected')))
    files.delete('/data/assets/failed/' + other + '.txt')
    const report = await executeMigration(review, chosen, abort().signal, undefined, abort().signal, true)
    const moved = [leaf, manual].map((source, i) => ({
      source, backup: review.backup + '/empty-folders/0000000' + (i + 1), status: 'moved',
    }))
    expect(report.cleanup).toEqual({ total: 2, folders: moved })
    expect(folders).toEqual(new Set(['/data/assets/empty', ...moved.map(m => m.backup)]))
    for (const folder of moved) {
      const i = mutations.indexOf(folder.backup)
      expect(JSON.parse(files.get(mutations[i - 1])!)).toMatchObject({
        phase: 'before-folder', source: folder.source, backup: folder.backup,
      })
      expect(JSON.parse(files.get(mutations[i + 1])!)).toMatchObject({ phase: 'folder-result', folder })
    }
    expect(JSON.parse(files.get(mutations.filter(p => p.includes('/progress/')).at(-1)!)!).cleanup).toEqual(report.cleanup)
  })

  it('leaves folders in place without opt-in', async () => {
    const { run, folders } = await setup()
    expect((await run(false)).cleanup).toBeUndefined()
    expect(folders).toEqual(new Set([leaf, manual]))
  })

  it.each(['hidden', 'link', 'empty child', 'late file'])('keeps nonempty ancestors with a %s', async problem => {
    const { run, files, folders, links, config } = await setup()
    if (problem === 'hidden') files.set(leaf + '/.hidden', '')
    if (problem === 'link') {
      folders.add(leaf + '/linked')
      links.add(leaf + '/linked')
    }
    if (problem === 'empty child') folders.add(leaf + '/empty')
    if (problem === 'late file') config.afterRecord = phase => {
      if (phase === 'before-folder') files.set(leaf + '/late', 'new')
    }
    expect((await run()).cleanup?.folders.map(f => f.status)).toEqual(['kept', 'kept'])
    expect(folders.has(leaf)).toBe(true)
  })

  it.each(['occupied', 'link', 'alias', 'unreadable', 'manifest'])('blocks a late %s before rename', async problem => {
    const { run, backup, files, folders, links, unreadable, config, review } = await setup()
    config.afterRecord = phase => {
      if (phase !== 'before-folder') return
      if (problem === 'occupied') files.set(backup, 'original')
      if (problem === 'link') links.add(manual)
      if (problem === 'alias') folders.add(leaf.toUpperCase().replace('/DATA/ASSETS/', '/data/assets/'))
      if (problem === 'unreadable') unreadable.add(leaf)
      if (problem === 'manifest') files.delete(review.backup + '/manifest.json')
    }
    const report = await run()
    expect(report.rows[0].status).toBe('done')
    expect(report.cleanup?.warning).toBeTruthy()
    expect(folders.has(leaf)).toBe(true)
    expect(folders.has(backup)).toBe(false)
  })

  it.each(['restore', 'conflict', 'lost reply', 'unload', 'stop'])('checks a submitted rename on %s', async problem => {
    const { run, backup, files, folders, config, mutations, stop, lifetime } = await setup()
    config.afterFolder = path => {
      if (path !== backup) return
      if (problem !== 'stop') files.set(backup + '/new', 'arrival')
      if (problem === 'lost reply') throw new Error('lost')
      if (problem === 'conflict') folders.add(leaf)
      if (problem === 'unload') lifetime.abort()
      if (problem === 'stop' || problem === 'restore') stop.abort()
    }
    const report = await run()
    expect(report.rows[0].status).toBe('done')
    const status = problem === 'stop' ? 'moved' : problem === 'restore' ? 'restored' : 'unknown'
    expect(report.cleanup?.folders).toMatchObject([{ status, source: leaf, backup }])
    if (problem !== 'stop') expect(report.cleanup?.warning).toBeTruthy()
    if (problem === 'restore') expect(files.get(leaf + '/new')).toBe('arrival')
    if (problem === 'conflict' || problem === 'lost reply') {
      expect(files.get(backup + '/new')).toBe('arrival')
      expect(mutations).not.toContain(leaf)
    }
    if (problem === 'unload') expect(mutations.at(-1)).toBe(backup)
    expect(folders.has(manual)).toBe(true)
  })
})

describe('monthly migration', () => {
  it('uses calendar fields, preserves full names, and rejects unsafe or invalid names', () => {
    expect(propose(path)).toEqual({ path, target })
    expect(propose('assets/' + other).target).toBe('assets/2024/01/' + other)
    for (const value of ['19000229000000', '20230229000000', '20240431000000', '20240101240000',
      '20240101006000', '20240101000060', '00000000000000']) {
      expect(propose('assets/' + value + '-abc1234').reason).toBeTruthy()
    }
    for (const value of ['../' + name, 'x%20' + name, '?' + name, '.' + name, other + '.sya',
      'CON.' + name, name + '.', name + '.zip', 'ocr-texts.json']) expect(propose('assets/' + value).reason).toBeTruthy()
  })

  it('does not stat or check references for exact destinations or invalid names', async () => {
    const { files, reads, scans, mutations } = host()
    files.clear()
    files.set(destination, 'file')
    files.set('/data/assets/notes.txt', 'invalid')
    expect(await previewMigration(abort().signal, 'recursive')).toMatchObject({
      placed: 1, rows: [{ path: 'assets/notes.txt', reason: '没有有效的思源 ID' }],
    })
    expect(await previewMigration(abort().signal, { path: target })).toMatchObject({ placed: 1, rows: [] })
    expect(reads.filter(value => /statAsset|lsNotebooks/.test(value))).toEqual([])
    expect(scans).toEqual([])
    expect(mutations).toEqual([])
  })

  it('checks only the clicked nested path and restores its literal basename in staging and backup', async () => {
    const { config, reads, scans, mutations, files } = host()
    const nested = 'assets/manual folder/old days/' + name
    config.sourcePath = nested
    files.set('/data/' + nested, 'nested content')
    const review = await previewMigration(abort().signal, { path: nested })
    expect(review.rows).toMatchObject([{ path: nested, count: 4, target }])
    expect(scans).toEqual([[encodeURI(nested), encodeURI(target)]])
    expect(reads).not.toContain('/api/file/readDir:/data/assets/2020')
    expect(mutations).toEqual([])
    const report = await executeMigration(review, defaults(review.rows), abort().signal)
    expect(report.rows).toMatchObject([{ path: nested, status: 'done' }])
    const backup = review.backup + '/originals/' + name
    expect(JSON.parse(files.get(mutations[0])!).mappings[0]).toMatchObject({
      source: '/data/' + nested, stage: review.backup + '/stage/' + name, backup, target: destination,
    })
    expect(files.get(backup)).toBe('nested content')
    expect(files.get(destination)).toBe('nested content')
    expect(files.get(source)).toBe('ABC')
    expect(files.has('/data/' + nested)).toBe(false)
  })

  it('recurses only through ordinary folders and reports skipped subtrees and read failures', async () => {
    const { files, links, reads, unreadable } = host()
    const old = 'assets/2024/01/01/' + other
    files.set('/data/' + old, 'old')
    files.delete('/data/assets/' + other)
    const unsafe = ['CON', 'linked', 'x%20y', 'CASE', 'case', '.hidden']
    for (const folder of [...unsafe, 'blocked']) files.set('/data/assets/' + folder + '/' + other, 'skip')
    links.add('/data/assets/linked')
    unreadable.add('/data/assets/blocked')
    const review = await previewMigration(abort().signal, 'recursive')
    expect(review.rows.find(row => row.path === old)?.count).toBe(0)
    for (const folder of [...unsafe, 'blocked']) {
      expect(review.rows.find(row => row.path === 'assets/' + folder)?.reason).toBeTruthy()
    }
    await previewMigration(abort().signal, { path: 'assets/linked/' + other })
    for (const folder of unsafe) expect(reads).not.toContain('/api/file/readDir:/data/assets/' + folder)
  })

  it.each([['x', 'x'], ['ABC', 'abc'], ['é', 'e\u0301']])('blocks both proposed aliases %s / %s', async (a, b) => {
    const { files, scans } = host()
    files.clear()
    files.set('/data/assets/A/' + a + name, 'A')
    files.set('/data/assets/B/' + b + name, 'B')
    const review = await previewMigration(abort().signal, 'recursive')
    expect(review.rows.map(row => row.reason)).toEqual(['多个文件指向同一目标', '多个文件指向同一目标'])
    expect(scans).toEqual([])
  })

  it('stops before a scan or manifest write if a nested ancestor becomes a link', async () => {
    const { links, mutations, scans } = host()
    const nested = 'assets/2020/' + name
    const review = await previewMigration(abort().signal, { path: nested })
    links.add('/data/assets/2020')
    const report = await executeMigration(review, new Set([nested]), abort().signal)
    expect(report.rows[0].status).toBe('failed')
    expect(scans).toHaveLength(1)
    expect(mutations).toEqual([])
  })

  it('refuses altered scope, target, collisions or selection before writing', async () => {
    const { mutations } = host()
    const review = await previewMigration(abort().signal)
    const row = review.rows[0]
    for (const altered of [
      { ...review, scope: { path: 'assets/' + other } },
      { ...review, rows: [{ ...row, target: path }] },
      { ...review, scope: 'recursive' as const, rows: [row, { ...row, path: 'assets/manual/' + name }] },
    ]) expect((await executeMigration(altered, selected, abort().signal)).issue).toBeTruthy()
    expect((await executeMigration(review, new Set([path, 'unknown']), abort().signal)).issue).toBeTruthy()
    expect(mutations).toEqual([])
  })

  it('previews without mutation, excludes encrypted notebooks and keeps zero references opt-in', async () => {
    const { mutations } = host()
    const review = await previewMigration(abort().signal)
    expect(review.excluded).toEqual(['Secret'])
    expect(review.rows).toMatchObject([{ path, target, count: 4 }, { path: 'assets/' + other, count: 0 }])
    expect(defaults(review.rows)).toEqual(selected)
    expect(selection(review.rows, selected).size).toBe(3)
    expect(selection(review.rows, new Set([...selected, 'assets/' + other])).size).toBe(4)
    expect(mutations).toEqual([])
  })

  it('blocks links, aliases, sidecars, occupied paths, destination references and incomplete coverage', async () => {
    const { links, config, files } = host()
    const blocked = async () => expect((await previewMigration(abort().signal)).rows[0].reason).toBeTruthy()
    links.add(source)
    await blocked()
    links.clear()
    for (const conflict of [source + '.sya', encodeURI(source), destination, destination.toUpperCase().replace('/DATA/ASSETS/', '/data/assets/')]) {
      files.set(conflict, 'XYZ')
      await blocked()
      files.delete(conflict)
    }
    files.set('/data/assets/2024/a', '')
    links.add('/data/assets/2024')
    await blocked()
    links.clear()
    config.occupied = true
    await blocked()
    config.occupied = false
    config.missing = true
    await blocked()
    config.missing = false
    config.skipped.push('book')
    await blocked()
    config.skipped.pop()
    config.references = [{ ...notes[0], type: 'ocr' }]
    await blocked()
  })

  it('shows the current group and performs content checks only at the two write boundaries', async () => {
    const { config, mutations } = host()
    const review = await previewMigration(abort().signal)
    const messages: string[] = []
    const reads: string[] = []
    config.onRead = file => { if (file.startsWith('/data/')) reads.push(messages.at(-1)!) }
    await executeMigration(review, new Set([path, 'assets/' + other]), abort().signal, message => {
      messages.push(message)
      if (message.startsWith('核对副本路径')) expect(mutations).not.toContain('dry')
      if (message.startsWith('改写前比对')) expect(mutations).not.toContain('apply')
    })
    expect(reads).toEqual([
      ...Array(4).fill('改写前比对文件内容 · 已处理 0 / 2 · 本组 2 项'),
      ...Array(4).fill('比对文件内容并备份原件 · 已处理 0 / 2 · 本组 2 项'),
    ])
    expect(messages.at(-1)).toBe('保存迁移结果…')
  })

  it.each(['size', 'before rewrite', 'before backup'])('keeps the original on a mismatch at %s', async when => {
    const { config, mutations, files, reads } = host()
    const review = await previewMigration(abort().signal)
    if (when === 'size') config.afterRename = () => { files.set(destination, 'AB') }
    if (when === 'before rewrite') config.wrongCopy = true
    if (when === 'before backup') config.afterApply = () => files.set(destination, 'abc')
    const report = await executeMigration(review, selected, abort().signal)
    expect(report.rows[0].status).toBe('failed')
    expect(files.get(source)).toBe('ABC')
    expect(mutations.includes('dry')).toBe(when !== 'size')
    expect(mutations.includes('apply')).toBe(when === 'before backup')
    expect(reads.filter(call => call.includes('getFile:/data/'))).toHaveLength(when === 'size' ? 0 : when === 'before rewrite' ? 2 : 4)
  })

  it.each([{ created: 1001 }, { updated: 1001 }, { downloaded: false }, { size: 2 }])(
    'rejects a transient EOF stat discrepancy %o', async change => {
      const { config, mutations, files } = host()
      const review = await previewMigration(abort().signal)
      let reading = false
      config.onRead = file => { if (file === destination) reading = true }
      config.onStat = file => {
        if (!reading || file !== target) return {}
        reading = false
        return change
      }
      const report = await executeMigration(review, selected, abort().signal)
      expect(report.rows[0].reason).toContain('无法重新核实')
      expect(mutations).not.toContain('apply')
      expect(files.get(source)).toBe('ABC')
    })

  it('retains both originals when stopped during paired checks', async () => {
    const { config, files, mutations } = host()
    const stop = abort()
    const review = await previewMigration(stop.signal)
    config.onRead = () => stop.abort()
    const report = await executeMigration(review, new Set([path, 'assets/' + other]), stop.signal, undefined, abort().signal)
    expect(report.rows.map(row => row.status)).toEqual(['stopped', 'stopped'])
    expect(mutations).toContain('dry')
    expect(mutations).not.toContain('apply')
    expect(files.get(source)).toBe('ABC')
    expect(files.get('/data/assets/' + other)).toBe('X')
  })

  it('re-reads directory evidence after streaming and isolates a failed pair member', async () => {
    const { config, links, files } = host()
    const review = await previewMigration(abort().signal)
    config.onRead = () => links.add(destination)
    const report = await executeMigration(review, new Set([path, 'assets/' + other]), abort().signal)
    expect(report.rows.find(row => row.path === path)?.status).toBe('failed')
    expect(report.rows.find(row => row.path === 'assets/' + other)?.status).toBe('done')
    expect(files.get(source)).toBe('ABC')
  })

  it('verifies copies, preserves occurrences, records history, and moves only checked originals', async () => {
    const { files, mutations } = host()
    const review = await previewMigration(abort().signal)
    const report = await executeMigration(review, new Set([path, 'assets/' + other]), abort().signal)
    expect(report.rows.map(row => row.status)).toEqual(['done', 'done'])
    const original = review.backup + '/originals/' + name
    expect(files.get(original)).toBe('ABC')
    expect(files.get(destination)).toBe('ABC')
    expect(files.has(source)).toBe(false)
    expect(files.get('/data/assets/2020/' + name)).toBe('nested')
    expect(mutations[0]).toBe(review.backup + '/manifest.json')
    expect(JSON.parse(files.get(mutations[0])!).mappings[0]).toMatchObject({ source, target: destination, backup: original })
    expect(mutations.filter(p => ['dry', 'apply', original].includes(p))).toEqual(['dry', 'apply', original])
    expect(JSON.parse(files.get(mutations.filter(p => p.includes('/progress/')).at(-1)!)!)).toMatchObject({ phase: 'end', historyPath: 'history/fixture' })
  })

  it('keeps all 114 backups and ordered group checkpoints without re-enumerating a growing flat directory', async () => {
    const { files, paths, review, mutations, visits, reads, streams } = await batch(114)
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.rows.filter(row => row.status === 'done')).toHaveLength(114)
    const { mappings } = JSON.parse(files.get(review.backup + '/manifest.json')!)
    expect(mappings).toHaveLength(114)
    for (const [i, file] of paths.entries()) {
      expect(files.get(mappings[i].backup)).toBe(file)
      expect(files.has('/data/' + file)).toBe(false)
    }
    const logs = mutations.filter(path => path.startsWith(review.backup + '/progress/'))
    const records = logs.map(path => JSON.parse(files.get(path)!))
    const width = records[3].paths.length
    expect(width).toBe(16)
    expect(logs).toHaveLength(4 + 2 * Math.ceil(paths.length / width))
    expect([...logs].sort()).toEqual(logs)
    for (const [index, log] of logs.entries()) {
      const page = String(Math.floor(index / 16) + 1).padStart(4, '0')
      expect(log).toBe(review.backup + '/progress/' + page + '/' + String(index + 1).padStart(8, '0') + '.json')
    }
    for (let i = 0, j = 3; i < paths.length; i += width, j += 2) {
      expect(records[j]).toMatchObject({ phase: 'before-backup', paths: paths.slice(i, i + width) })
      expect(records[j + 1]).toMatchObject({ phase: 'backup-result', results: report.rows.slice(i, i + width) })
    }
    expect(records.at(-1)).toMatchObject({ phase: 'end', rows: report.rows })
    expect(mutations.filter(value => value === 'apply')).toHaveLength(1)
    expect(streams.peak).toBeLessThanOrEqual(4)
    expect(streams.active).toBe(0)
    const bodies = reads.filter(value => value.includes('/getFile:/data/')).sort()
    expect(bodies).toEqual(mappings.flatMap(({ source, target }: { source: string; target: string }) =>
      Array(2).fill(['/api/file/getFile:' + source, '/api/file/getFile:' + target]).flat()).sort())
    // The serial run needed about 85 readDir requests per attachment.
    expect(reads.filter(value => value.includes('/readDir:')).length).toBeLessThan(10 * paths.length)
    expect(visits.progress).toBeLessThan(232 ** 2 / 5)
    expect(visits.originals).toBeLessThan(114 ** 2 / 3)
  }, 15000)

  it('isolates lost copy replies, stage links and new aliases before publishing', async () => {
    const { paths, review, files, links, config } = await batch(4)
    const targets = paths.map(path => '/data/' + propose(path).target)
    config.afterCopy = original => {
      if (original === '/data/' + paths[0]) throw new Error('lost reply')
      links.add(review.backup + '/stage/' + paths[1].slice(7))
      files.set(targets[2].replace('batch-', 'BATCH-'), 'other')
    }
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.rows.map(row => row.status)).toEqual(['failed', 'failed', 'failed', 'done'])
    expect(report.touched).toEqual(new Set([paths[3], targets[3].slice(6)]))
    for (const target of targets.slice(0, 3)) expect(files.has(target)).toBe(false)
  })

  it('distinguishes active placement from finished work and stops further submissions', async () => {
    const { paths, review, config, mutations } = await batch(4)
    const stop = abort()
    const messages: string[] = []
    config.afterRename = () => stop.abort()
    const report = await executeMigration(review, new Set(paths), stop.signal, message => messages.push(message), abort().signal)
    expect(messages.filter(message => message.startsWith('放置副本'))).toEqual(['放置副本 · 已处理 0 / 4 · 本组 4 项'])
    expect(mutations.filter(value => value === 'copy')).toHaveLength(4)
    expect(report.touched).toEqual(new Set([paths[0], propose(paths[0]).target]))
    expect(report.rows.map(row => row.status)).toEqual(Array(4).fill('stopped'))
    expect(mutations).not.toContain('dry')
  })

  it.each(['source', 'target', 'sidecar', 'link', 'alias'].flatMap(change => [true, false].map(applied => ({ change, applied }))))(
    'catches a changed $change while later pairs stream (applied=$applied)', async ({ change, applied }) => {
    const { paths, review, files, links, config } = await batch(4)
    const first = '/data/' + paths[0]
    const target = '/data/' + propose(paths[0]).target
    config.onRead = file => {
      if (config.applied !== applied || file !== '/data/' + paths[2]) return
      if (change === 'source') files.set(first, 'changed')
      if (change === 'target') files.set(target, 'changed')
      if (change === 'sidecar') files.set(first + '.sya', 'new')
      if (change === 'link') links.add(target)
      if (change === 'alias') files.set(first.replace('batch-', 'BATCH-'), 'alias')
    }
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.rows.map(row => row.status)).toEqual(['failed', 'done', 'done', 'done'])
    expect(files.has(first)).toBe(true)
  })

  it.each(['before-backup', 'backup-result'])('halts on a lost %s checkpoint reply', async phase => {
    const { paths, review, files, config, mutations } = await batch(17)
    config.afterRecord = name => { if (name === phase) throw new Error('lost checkpoint') }
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.issue).toContain('lost checkpoint')
    const logs = mutations.filter(path => path.includes('/progress/')).map(path => JSON.parse(files.get(path)!))
    expect(logs.filter(record => record.phase === 'before-backup')).toHaveLength(1)
    expect(report.rows.filter(row => row.status === 'done')).toHaveLength(phase === 'before-backup' ? 0 : logs[3].paths.length)
    expect(logs.at(-1)).toMatchObject({ phase: 'end', rows: report.rows })
  })

  it.each(['stop', 'unload'])('settles submitted backups after %s and never resubmits a lost reply', async action => {
    const { paths, review, files, config, mutations } = await batch(4)
    const stop = abort(), lifetime = abort()
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    let started = false
    config.afterRename = (file, target) => {
      if (!target.includes('/originals/')) return
      if (file === '/data/' + paths[0]) throw new Error('lost reply')
      started = true
      if (action === 'stop') stop.abort()
      else lifetime.abort()
      return pending
    }
    let finished = false
    const run = executeMigration(review, new Set(paths), stop.signal, undefined, lifetime.signal)
      .finally(() => { finished = true })
    await vi.waitFor(() => expect(started).toBe(true))
    expect(finished).toBe(false)
    expect(mutations.at(-1)).toContain('/originals/')
    release()
    const report = await run
    expect(mutations.filter(path => path.includes('/originals/'))).toHaveLength(2)
    if (action === 'unload') {
      expect(mutations.at(-1)).toContain('/originals/')
      return
    }
    expect(report.rows.map(row => row.status)).toEqual(['failed', 'done', 'stopped', 'stopped'])
    expect(report.rows[0].reason).toContain('lost reply')
    expect(JSON.parse(files.get(mutations.filter(p => p.includes('/progress/')).at(-2)!)!)).toMatchObject({ phase: 'backup-result', results: report.rows })
    expect(JSON.parse(files.get(mutations.filter(p => p.includes('/progress/')).at(-1)!)!)).toMatchObject({ phase: 'end', rows: report.rows })
  })

  it('keeps manifest paths stable across skipped rows and rejects an occupied backup', async () => {
    const { files, paths, review, config } = await batch(18)
    const occupied = review.backup + '/originals/0002/' + paths[16].slice(7)
    config.afterApply = () => files.set(occupied, 'existing')
    files.delete('/data/' + paths[0])
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.rows.filter(row => row.status === 'failed').map(row => row.path)).toEqual([paths[0], paths[16]])
    expect(files.get(occupied)).toBe('existing')
    expect(files.get('/data/' + paths[16])).toBe(paths[16])
    const { mappings } = JSON.parse(files.get(review.backup + '/manifest.json')!)
    expect(files.get(mappings[17].backup)).toBe(paths[17])
  })

  it('stops at an unsafe progress subdirectory and leaves the previous checkpoint intact', async () => {
    const { files, paths, links, config, review } = await batch(114)
    const folder = review.backup + '/progress/0002'
    config.afterApply = () => {
      files.set(folder + '/sentinel', 'existing')
      links.add(folder)
    }
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.issue).toContain('无法确认普通文件或目录')
    expect(files.has(folder + '/00000017.json')).toBe(false)
    expect(files.has(review.backup + '/progress/0001/00000016.json')).toBe(true)
    expect(files.get('/data/' + paths.at(-1))).toBe(paths.at(-1))
  })

  it.each(['workspace', 'metadata', 'reference', 'collision', 'bytes', 'flag', 'cell', 'reply'] as const)(
    'retains originals on changed or uncertain %s', async failure => {
      const { files, config, mutations } = host()
      const review = await previewMigration(abort().signal)
      if (failure === 'workspace') config.workspaceDir = 'another'
      if (failure === 'metadata') config.updated++
      if (failure === 'reference') config.references = notes.slice(1)
      if (failure === 'collision') config.afterCopy = () => files.set(destination, 'other')
      if (failure === 'bytes') config.wrongCopy = true
      if (failure === 'flag') config.dryRunFlag = false
      if (failure === 'cell') config.wrongCell = true
      if (failure === 'reply') config.lostReply = true
      const report = await executeMigration(review, selected, abort().signal)
      expect(report.rows[0].status).toBe('failed')
      expect(files.get(source)).toBe('ABC')
      if (failure === 'collision') expect(files.get(destination)).toBe('other')
      if (failure !== 'cell' && failure !== 'reply') expect(mutations).not.toContain('apply')
      else expect(files.get(destination)).toBe('ABC')
    })

  it('waits for submitted changes and records a stop without moving the original', async () => {
    const { config, files } = host()
    const stop = abort()
    config.afterApply = () => stop.abort()
    const review = await previewMigration(stop.signal)
    const report = await executeMigration(review, selected, stop.signal, undefined, abort().signal)
    expect(report).toMatchObject({ historyPath: 'history/fixture', rows: [{ status: 'stopped' }] })
    expect(files.get(source)).toBe('ABC')
    expect(files.get(destination)).toBe('ABC')
  })

  it('identifies the unconfirmed record when a stop races its acknowledgement', async () => {
    const { files, config, mutations } = host()
    const stop = abort()
    config.afterRecord = phase => {
      if (phase === 'before-relink') {
        stop.abort()
        throw stop.signal.reason
      }
    }
    const review = await previewMigration(abort().signal)
    const result = await executeMigration(review, selected, stop.signal, undefined, abort().signal)
    expect(result.publication?.available).toBe(true)
    expect(mutations).not.toContain('apply')
    expect(files.get(review.backup + '/report.md')).toContain('未能确认进度记录 `progress/00000002.json`')
  })

  it('retains pre-move recovery instructions on an interrupted final reply', async () => {
    const { config, files, mutations } = host()
    config.afterMove = () => { throw new Error('lost') }
    const review = await previewMigration(abort().signal)
    const report = await executeMigration(review, selected, abort().signal)
    expect(report.rows[0].reason).toContain('移动结果未知')
    const backup = review.backup + '/originals/' + name
    expect(files.get(backup)).toBe('ABC')
    expect(JSON.parse(files.get(mutations[mutations.indexOf(backup) - 1])!)).toMatchObject({ phase: 'before-backup', path })
  })

  it('refuses to publish a staged copy if the recovery manifest disappears', async () => {
    const { config, files } = host()
    const review = await previewMigration(abort().signal)
    config.afterCopy = () => files.delete(review.backup + '/manifest.json')
    const report = await executeMigration(review, selected, abort().signal)
    expect(report.rows[0].status).toBe('failed')
    expect(files.has(destination)).toBe(false)
    expect(files.get(source)).toBe('ABC')
  })

  it('serializes checks, refuses stale review objects and invalidates only affected observations', async () => {
    const { stored, mutations } = host()
    const usage = new UsageService()
    await usage.start('selected', [path, 'assets/' + other])
    await usage.previewMigration()
    const state = usage.getSnapshot().migration
    if (state?.phase !== 'review') throw new Error()
    await usage.start('current', [target])
    expect(usage.getSnapshot().scope).toBe('selected')
    await usage.migrate({ ...state.review }, selected)
    expect(mutations).toEqual([])
    const run = usage.migrate(state.review, selected)
    await usage.migrate(state.review, selected)
    await run
    expect(mutations.filter(value => value === 'apply')).toHaveLength(1)
    expect([...usage.getSnapshot().latest.keys()]).toEqual(['assets/' + other])
    expect(stored.mock.calls.at(-1)![1]).not.toContain(name)
    expect(usage.getSnapshot().revision).toBe(1)
    usage.dispose()
  })

  it('does not issue any more writes after unload during a submitted copy', async () => {
    const { config, mutations, files } = host()
    const usage = new UsageService()
    await usage.previewMigration()
    const state = usage.getSnapshot().migration
    if (state?.phase !== 'review') throw new Error()
    config.afterCopy = () => usage.dispose()
    await usage.migrate(state.review, selected)
    expect(mutations.at(-1)).toBe('copy')
    expect(files.get(source)).toBe('ABC')
  })
})
