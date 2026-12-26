import { afterEach, expect, it, vi } from 'vitest'
import { setLocale } from '../i18n'
import { UsageService } from '../usage'
import { conversionActions } from './action'
import { defaults, type Conversion } from './selection'

const notebook = '20261226000000-aaaaaaa'
const rootID = '20261226000000-bbbbbbb'
const blockID = '20261226000000-ccccccc'
const path = 'assets/a b-20230208130724-abcdefg.png'
const source = 'assets/a%20b-20230208130724-abcdefg.png'
const destination = 'assets/a.avif'
const ref = { type: 'link', notebook, rootID, blockID, oldPath: path, reference: source, relinkable: true }
const original = new Uint8Array(100)
const candidate = new Uint8Array(99)

function setup() {
  vi.useFakeTimers()
  setLocale('en')
  const book = { id: notebook, closed: false, encrypted: false }
  vi.stubGlobal('window', { siyuan: { config: { readonly: false }, notebooks: [book] } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const image = { dataset: { src: source } }
  const block = { dataset: { nodeId: blockID } }
  const element = { querySelector: () => image, isConnected: true, closest: (key: string) => key === '[data-node-id]' ? block : null }
  const protyle = { block: { rootID }, notebookId: notebook, disabled: false, wysiwyg: { element: { contains: () => true } } }
  const row = { name: 'a b-20230208130724-abcdefg.png', isDir: false, isSymlink: false }
  const privateFiles: unknown[] = []
  const stat = { size: original.length, downloaded: true }
  const resources = new Map([['/' + source, original], ['/' + destination, candidate]])
  const fetch = vi.fn(async (route: string, init: RequestInit) => {
    if (resources.has(route)) return new Response(resources.get(route))
    const query = JSON.parse(String(init.body))
    const data = route.endsWith('/getWorkspaceInfo') ? { workspaceDir: 'workspace' }
      : route.endsWith('/lsNotebooks') ? { notebooks: [book] }
      : route.endsWith('/getBlockInfo') ? { box: notebook, rootID, path: '/' + rootID + '.sy' }
      : route.endsWith('/statAsset') ? query.path === path ? stat : { size: candidate.length }
      : query.path === '/data' ? [{ name: 'assets', isDir: true, isSymlink: false }]
      : query.path === '/data/assets' ? [row, { ...row, name: 'a.avif' }]
      : privateFiles
    return Response.json({ code: 0, data })
  })
  vi.stubGlobal('fetch', fetch)
  const encode = vi.fn((): File | undefined => new File([candidate], 'a b-20230208130724-abcdefg.avif', { type: 'image/avif' }))
  const terminate = vi.fn()
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: File }) => void
    postMessage(_job: Conversion) {
      const data = encode()
      if (data) queueMicrotask(() => this.onmessage({ data }))
    }
    terminate = terminate
  })
  const name = 'a b-20230208130724-abcdefg.avif'
  const upload = { succFiles: [{ index: 0, name, path: destination }], succMap: { [name]: destination } }
  const references = [{ ...ref }]
  const post = vi.fn(async (route: string, body: { dryRun?: boolean }) => {
    if (route.endsWith('/upload')) return { code: 0, data: upload }
    const { dryRun } = body
    const item = { oldPath: source, newPath: destination, ok: true, updated: dryRun ? 0 : 1, references }
    return { code: 0, data: { dryRun, items: [item], skippedNotebooks: ['secret'], unavailableAttributeViews: [{}] } }
  })
  const confirm = vi.fn()
  const showMessage = vi.fn((_text: string) => 'progress')
  const hideMessage = vi.fn()
  const on = vi.fn()
  const usage = new UsageService()
  const actions = conversionActions({ on, off: vi.fn(), once: vi.fn(), emit: vi.fn() }, usage, () => defaults,
    { confirm, showMessage, hideMessage, fetchSyncPost: post as unknown as typeof import('siyuan').fetchSyncPost })
  function menu() {
    const addItem = vi.fn()
    on.mock.calls[0][1]({ detail: { element, protyle, menu: { addItem } } })
    return addItem.mock.calls[0]?.[0]
  }
  async function run(editor = true) {
    const action = editor ? menu() : actions.resource(path)
    action.click()
    expect(post).not.toHaveBeenCalled()
    expect(confirm.mock.calls[0][1]).toContain('across the workspace')
    confirm.mock.calls[0][2]()
    await vi.advanceTimersByTimeAsync(0)
  }
  return { run, actions, image, protyle, row, privateFiles, stat, resources, encode, terminate,
    references, post, showMessage, hideMessage, usage, menu, upload }
}

afterEach(() => {
  setLocale('zh-CN')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each([true, false])('checks the bytes and relinks once after a dry run (editor %s)', async editor => {
  const { run, post, usage, showMessage } = setup()
  await run(editor)
  expect(post).toHaveBeenCalledTimes(3)
  expect((post.mock.calls[0][1] as FormData).get('assetsDirPath')).toBe('assets/2023/02')
  const mappings = [{ oldPath: source, newPath: destination }]
  expect(post.mock.calls.slice(1).map(call => call[1])).toEqual([{ mappings, dryRun: true }, { mappings, dryRun: false }])
  expect(showMessage.mock.calls[0][0]).toContain('Updated 1 reference')
  expect(showMessage.mock.calls[0][0]).toContain('Skipped 1 notebook')
  expect(showMessage.mock.calls[0][0]).toContain('1 database was unavailable')
  expect(usage.getSnapshot().revision).toBe(1)
})

it('omits private, invalid, read-only, unsupported and unloaded actions', () => {
  const { menu, actions, image, protyle } = setup()
  for (const raw of ['assets/a.png?box=' + notebook, 'assets/x/../a.png', 'assets/a.avif', 'https://host/a.png']) {
    image.dataset.src = raw
    expect(menu()).toBeUndefined()
    expect(actions.resource(raw)).toBeUndefined()
  }
  image.dataset.src = source
  protyle.disabled = true
  expect(menu()).toBeUndefined()
  actions.stop()
  expect(actions.resource(path)).toBeUndefined()
})

it.each(['private', 'symlink', 'deferred', 'stale', 'timeout'])('stops before upload on %s', async kind => {
  const { privateFiles, row, stat, image, encode, run, post, usage, terminate } = setup()
  if (kind === 'private') privateFiles.push({ name: 'assets', isDir: true })
  if (kind === 'symlink') row.isSymlink = true
  if (kind === 'deferred') stat.downloaded = false
  if (kind === 'stale') encode.mockImplementationOnce(() => {
    image.dataset.src = 'assets/changed.png'
    return new File([candidate], 'a b-20230208130724-abcdefg.avif')
  })
  if (kind === 'timeout') encode.mockReturnValueOnce(undefined)
  await run()
  if (kind === 'timeout') {
    await vi.advanceTimersByTimeAsync(30001)
    expect(terminate).toHaveBeenCalledOnce()
  }
  expect(post).not.toHaveBeenCalled()
  expect(usage.getSnapshot().revision).toBeUndefined()
  expect(usage.getSnapshot().converting).toBe(false)
})

it.each(['no refs', 'metadata', 'wrong block', 'unrelinkable', 'wrong path', 'source bytes', 'destination bytes', 'unsafe upload'])
  ('stops before reference write on %s', async kind => {
    const { run, references, resources, upload, post, usage, encode } = setup()
    if (kind === 'no refs') references.length = 0
    if (kind === 'metadata') references[0].type = 'ocr'
    if (kind === 'wrong block') references[0].blockID = 'other'
    if (kind === 'unrelinkable') references[0].relinkable = false
    if (kind === 'wrong path') references[0].reference = 'assets/other.png'
    if (kind === 'source bytes') encode.mockImplementationOnce(() => {
      resources.set('/' + source, original.slice().fill(1))
      return new File([candidate], 'a b-20230208130724-abcdefg.avif')
    })
    if (kind === 'destination bytes') resources.set('/' + destination, candidate.slice().fill(1))
    if (kind === 'unsafe upload') upload.succFiles[0].path = upload.succMap['a b-20230208130724-abcdefg.avif'] = 'assets/../a.avif'
    await run(kind !== 'no refs' && kind !== 'metadata')
    expect(post).toHaveBeenCalledTimes(kind === 'unsafe upload' ? 1 : 2)
    expect(usage.getSnapshot().revision).toBe(1)
  })

it('refreshes on lost replies and never retries an uncertain write', async () => {
  const { run, post, usage, showMessage } = setup()
  const respond = post.getMockImplementation()!
  post.mockImplementation(async (route, body) => {
    if (body.dryRun === false) throw new Error('lost reply')
    return respond(route, body)
  })
  await run()
  expect(post).toHaveBeenCalledTimes(3)
  expect(showMessage.mock.calls[0][0]).toContain('Some references may have changed')
  expect(usage.getSnapshot().revision).toBe(1)
})

it('clears progress and stops an active worker on unload', async () => {
  const { usage, actions, run, post, showMessage, hideMessage, terminate, encode } = setup()
  encode.mockReturnValueOnce(undefined)
  await run()
  await vi.advanceTimersByTimeAsync(1000)
  expect(showMessage.mock.calls[0][0]).toContain('Converting')
  actions.stop()
  usage.dispose()
  await vi.advanceTimersByTimeAsync(0)
  expect(terminate).toHaveBeenCalledOnce()
  expect(post).not.toHaveBeenCalled()
  expect(hideMessage).toHaveBeenCalledExactlyOnceWith('progress')
  expect(showMessage).toHaveBeenCalledOnce()
})
