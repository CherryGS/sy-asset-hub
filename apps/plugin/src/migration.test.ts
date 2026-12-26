import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeMigration, previewMigration } from './migration'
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
  const visits = { progress: 0, originals: 0 }
  const config = {
    sourcePath: path, workspaceDir: 'Z:/workspace', updated: 1000, references: notes, applied: false, occupied: false,
    missing: false, skipped: ['secret'], dryRunFlag: true, wrongCopy: false, wrongCell: false, lostReply: false,
    afterCopy: () => {}, afterApply: () => {}, afterMove: () => {}, onRead: () => {},
    afterFolder: (_backup: string) => {}, afterRecord: (_phase: string) => {},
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
          : ok({ created: 1000, updated: config.updated, size: content.length })
      }
      case 'findAssetReferences':
        scans.push(body.paths)
        return ok({ skippedNotebooks: config.skipped, items: config.missing ? [] : body.paths.map((p: string) => item(p)) })
      case 'getFile':
        config.onRead()
        return new Response(files.get(file))
      case 'putFile': {
        const path = String(form!.get('path'))
        if (files.has(path)) throw new Error('overwritten')
        mutations.push(path)
        files.set(path, await (form!.get('file') as Blob).text())
        config.afterRecord(JSON.parse(files.get(path)!).phase)
        return ok(null)
      }
      case 'workspaceCopyFiles': {
        mutations.push('copy')
        const original = body.srcs[0]
        const bytes = files.get(original)
        if (bytes == null) throw new Error('no source')
        files.set(body.destDir + '/' + original.split('/').at(-1), config.wrongCopy ? 'ABC'.toLowerCase() : bytes)
        config.afterCopy()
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
          config.afterFolder(body.newPath)
          return ok(null)
        }
        if (!files.has(file) || files.has(body.newPath)) throw new Error('conflict')
        mutations.push(body.newPath)
        files.set(body.newPath, files.get(file)!)
        files.delete(file)
        if (file === source) config.afterMove()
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
  return { files, folders, links, mutations, config, stored, visits, reads, scans, unreadable }
}

async function batch(count: number) {
  const state = host()
  const paths = Array.from({ length: count }, (_, i) => 'assets/batch-' + i + '-20261226010101-abc1234.txt')
  for (const file of paths) state.files.set('/data/' + file, file)
  const review = await previewMigration(abort().signal)
  return { ...state, paths, review }
}
afterEach(() => vi.unstubAllGlobals())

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
    expect(JSON.parse(files.get(mutations.at(-1)!)!).cleanup).toEqual(report.cleanup)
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
    expect(report.cleanup?.folders).toEqual([{ status, source: leaf, backup }])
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

  it('reports both content passes while reading, counting completed comparisons before relinking', async () => {
    const { config, mutations } = host()
    const review = await previewMigration(abort().signal)
    const messages: string[] = []
    const reads: string[] = []
    config.onRead = () => { reads.push(messages.at(-1)!) }
    await executeMigration(review, new Set([path, 'assets/' + other]), abort().signal, message => {
      messages.push(message)
      if (message.startsWith('校验副本内容')) expect(mutations).not.toContain('dry')
      if (message.startsWith('改写前复核副本')) expect(mutations).not.toContain('apply')
    })
    expect(messages.filter(message => /校验副本内容|改写前复核副本/.test(message))).toEqual([
      '校验副本内容 0 / 2', '校验副本内容 1 / 2', '校验副本内容 2 / 2',
      '改写前复核副本 0 / 2', '改写前复核副本 1 / 2', '改写前复核副本 2 / 2',
    ])
    expect(reads[0]).toBe('校验副本内容 0 / 2')
    expect(reads[4]).toBe('改写前复核副本 0 / 2')
    expect(messages.at(-1)).toBe('保存迁移结果…')
  })

  it('retains both originals when stopped during paired checks', async () => {
    const { config, files, mutations } = host()
    const stop = abort()
    const review = await previewMigration(stop.signal)
    config.onRead = () => stop.abort()
    const report = await executeMigration(review, new Set([path, 'assets/' + other]), stop.signal, undefined, abort().signal)
    expect(report.rows.map(row => row.status)).toEqual(['stopped', 'stopped'])
    expect(mutations).not.toContain('dry')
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
    expect(JSON.parse(files.get(mutations.at(-1)!)!)).toMatchObject({ phase: 'end', historyPath: 'history/fixture' })
  })

  it('keeps all 114 backups and 232 ordered checkpoints without re-enumerating a growing flat directory', async () => {
    const { files, paths, review, mutations, visits } = await batch(114)
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.rows.filter(row => row.status === 'done')).toHaveLength(114)
    const { mappings } = JSON.parse(files.get(review.backup + '/manifest.json')!)
    expect(mappings).toHaveLength(114)
    for (const [i, file] of paths.entries()) {
      expect(files.get(mappings[i].backup)).toBe(file)
      expect(files.has('/data/' + file)).toBe(false)
    }
    const logs = mutations.filter(path => path.startsWith(review.backup + '/progress/'))
    expect(logs).toHaveLength(232)
    expect([...logs].sort()).toEqual(logs)
    expect(logs.map(path => Number(path.split('/').at(-1)!.slice(0, -5)))).toEqual(Array.from({ length: 232 }, (_, i) => i + 1))
    expect(JSON.parse(files.get(logs.at(-1)!)!).phase).toBe('end')
    // Two directory passes per write. A flat layout visits 232² and 114² entries.
    expect(visits.progress).toBeLessThan(232 ** 2 / 5)
    expect(visits.originals).toBeLessThan(114 ** 2 / 3)
  }, 15000)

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
    const { files, paths, links, config, review } = await batch(8)
    const folder = review.backup + '/progress/0002'
    config.afterApply = () => {
      files.set(folder + '/sentinel', 'existing')
      links.add(folder)
    }
    const report = await executeMigration(review, new Set(paths), abort().signal)
    expect(report.issue).toContain('无法确认普通文件或目录')
    expect(files.has(folder + '/00000017.json')).toBe(false)
    expect(files.has(review.backup + '/progress/0001/00000016.json')).toBe(true)
    expect(files.get('/data/' + paths[7])).toBe(paths[7])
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
