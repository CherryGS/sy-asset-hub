import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeMigration, previewMigration } from './migration'
import { defaults, propose, selection } from './migrationRules'
import { UsageService } from './usage'

const name = 'first draft.v2-20240229235959-abc1234.png'
const other = '20240101000000-abcdefg'
const path = 'assets/' + name
const target = 'assets/2024/02/29/' + name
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
// replies. A directory exists when it contains at least one file.
function host() {
  const files = new Map([[source, 'ABC'], ['/data/assets/' + other, 'X'], ['/data/assets/2020/' + name, 'nested']])
  const links = new Set<string>()
  const mutations: string[] = []
  const visits = { progress: 0, originals: 0 }
  const config = {
    workspaceDir: 'Z:/workspace', updated: 1000, references: notes, applied: false, occupied: false,
    missing: false, skipped: ['secret'], dryRunFlag: true, wrongCopy: false, wrongCell: false, lostReply: false,
    afterCopy: () => {}, afterApply: () => {}, afterMove: () => {}, onRead: () => {},
  }
  const stored = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: stored })
  function item(encoded: string, newPath = '') {
    const oldPath = decodeURI(encoded)
    const present = oldPath === (config.applied ? target : path) || (config.occupied && oldPath === target)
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
    switch (route.split('/').at(-1)) {
      case 'getWorkspaceInfo': return ok({ workspaceDir: config.workspaceDir, siyuanVer: '3.9.1' })
      case 'lsNotebooks': return ok({ notebooks: [ordinary, secret] })
      case 'readDir': {
        const prefix = file === '/' ? '/' : file + '/'
        const names = new Map<string, boolean>()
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
        return ok({ skippedNotebooks: config.skipped, items: config.missing ? [] : body.paths.map((p: string) => item(p)) })
      case 'getFile':
        config.onRead()
        return new Response(files.get(file))
      case 'putFile': {
        const path = String(form!.get('path'))
        if (files.has(path)) throw new Error('overwritten')
        mutations.push(path)
        files.set(path, await (form!.get('file') as Blob).text())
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
  return { files, links, mutations, config, stored, visits }
}

async function batch(count: number) {
  const state = host()
  const paths = Array.from({ length: count }, (_, i) => 'assets/batch-' + i + '-20261226010101-abc1234.txt')
  for (const file of paths) state.files.set('/data/' + file, file)
  const review = await previewMigration(abort().signal)
  return { ...state, paths, review }
}
afterEach(() => vi.unstubAllGlobals())

describe('root-only migration', () => {
  it('uses calendar fields, preserves full names, and rejects unsafe or invalid names', () => {
    expect(propose(name)).toEqual({ path, target })
    expect(propose(other).target).toBe('assets/2024/01/01/' + other)
    for (const value of ['19000229000000', '20230229000000', '20240431000000', '20240101240000',
      '20240101006000', '20240101000060', '00000000000000']) {
      expect(propose(value + '-abc1234').reason).toBeTruthy()
    }
    for (const value of ['folder/' + name, 'x%20' + name, '?' + name, '.' + name, other + '.sya',
      'CON.' + name, name + '.', name + '.zip', 'ocr-texts.json']) expect(propose(value).reason).toBeTruthy()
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
