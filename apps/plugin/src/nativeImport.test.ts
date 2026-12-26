import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IAssetUploadDecision, IAssetUploadResult, IEventBusMap, IProtyle } from 'siyuan'
import { listenForImports } from './nativeImport'
import { defaults, type Conversion, type Outcome } from './avif/selection'
import { importNotice } from './monthlyImport'

type Detail = IEventBusMap['before-upload-assets']
const notebook = '20261226000000-aaaaaaa'
const root = '20261226000000-bbbbbbb'
const folder = 'assets/2026/01'
const monthly = folder + '/x.png'
const skipped = '本次未自动整理，已交由思源处理'
const unknown = '未能确认资源存放位置'
const x = new File(['x'], '<x>.png')
const y = new File(['y'], x.name)
const fileInput = { kind: 'files' as const, files: [x] }
const local = { kind: 'local-files' as const, files: [{ path: 'x', size: 1 }] }

function setup(supported = true, settings = defaults, mobile = false, filing: { monthly?: boolean } = { monthly: true }, watching = true) {
  const on = vi.fn()
  const off = vi.fn()
  const notify = vi.fn()
  const arrived = vi.fn()
  const stop = listenForImports({ on, off, once: vi.fn(), emit: vi.fn() }, () => supported, notify,
    () => ({ avif: settings, ...filing, mobile, arrived: watching ? arrived : undefined }))
  const before = on.mock.calls[0][1]
  const upload: NonNullable<IProtyle['options']['upload']> = {
    url: '/upload', fieldName: 'file[]', extraData: { custom: 'keep' },
  }
  const editor = { notebookId: notebook, block: { rootID: root }, options: { upload }, upload: {} } as IProtyle

  const box = { id: notebook, closed: false, encrypted: false }
  const block = { box: notebook, rootID: root, path: '/' + root + '.sy' }
  const directories: Record<string, unknown[]> = {}
  const fetch = vi.fn(async (route: string, options: RequestInit) => {
    const { path } = JSON.parse(String(options.body))
    const data = route.endsWith('/lsNotebooks') ? { notebooks: [box] }
      : route.endsWith('/getBlockInfo') ? block : directories[path] ?? []
    return Response.json({ code: 0, data })
  })
  vi.stubGlobal('fetch', fetch)

  function start(overrides: Partial<Detail> = {}) {
    const controller = new AbortController()
    let complete!: (result: IAssetUploadResult) => void
    let decision: PromiseLike<IAssetUploadDecision> | undefined
    const detail: Detail = {
      requestId: 'test', signal: controller.signal, protyle: editor,
      input: fileInput, source: 'paste', target: 'editor',
      respondWith(response) { expect(decision).toBeUndefined(); decision = Promise.resolve(response) },
      onComplete(callback) { complete = callback },
      ...overrides,
    }
    expect(before({ detail })).toBeUndefined()
    expect(complete).toBeTypeOf('function')
    return {
      decision, controller, complete,
      async finish(path = monthly, status: IAssetUploadResult['status'] = 'success') {
        complete({ requestId: 'test', status, input: detail.input, acceptedInput: detail.input,
          succFiles: [{ index: 0, name: 'x', path }] })
        await vi.advanceTimersByTimeAsync(0)
      },
    }
  }
  function form(files = [x]) {
    upload.validate?.(files)
    return upload.extraData
  }
  return { start, form, upload, editor, notify, arrived, box, block, directories, fetch, stop, off, before }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date(2026, 0, 31, 23, 59, 59))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each(['paste', 'drop', 'file-picker'] as const)('leaves %s entirely native by default without an open tab', async source => {
  const { start, fetch, upload, notify } = setup(true, defaults, false, {}, false)
  const request = start({ source })
  expect(request.decision).toBeUndefined()
  await request.finish('assets/x.png')
  expect(fetch).not.toHaveBeenCalled()
  expect(upload.validate).toBeUndefined()
  expect(notify).not.toHaveBeenCalled()
})

it('uses the saved choice at request start and still reports native arrivals to open tabs', async () => {
  const filing = { monthly: true }
  const { start, form, arrived, notify, box } = setup(true, defaults, false, filing)
  const enabled = start()
  filing.monthly = false
  await enabled.decision
  expect(form()?.assetsDirPath).toBe(folder)
  await enabled.finish()
  const native = start()
  expect(native.decision).toBeUndefined()
  expect(form()).toEqual({ custom: 'keep' })
  filing.monthly = true
  await native.finish('assets/x.png')
  filing.monthly = false
  box.encrypted = true
  await start().finish('assets/private.png')
  expect(arrived.mock.calls).toEqual([[[monthly]], [['assets/x.png']]])
  expect(notify).not.toHaveBeenCalled()
})

it.each(['paste', 'drop', 'file-picker'] as const)('uses the initial local month once for %s', async source => {
  const { start, form, upload, notify } = setup()
  const descriptors = Object.getOwnPropertyDescriptors(upload)
  const request = start({ source })
  vi.setSystemTime(new Date(2026, 1, 1))
  const response = await request.decision
  expect(response).toEqual({ action: 'replace', input: fileInput })
  expect(response?.action === 'replace' && response.input.files[0]).toBe(x)
  expect(form()).toEqual({ custom: 'keep', assetsDirPath: folder })
  expect(Object.getOwnPropertyDescriptors(upload)).toEqual(descriptors)
  expect(form()).toEqual({ custom: 'keep' })
  const next = start()
  await next.decision
  expect(form()?.assetsDirPath).toBe('assets/2026/02')
  await next.finish('assets/old/x.png')
  await request.finish()
  expect(notify.mock.calls).toEqual([[unknown]])
})

it.each(['encrypted', 'notebook', 'parent', 'local', 'explicit'])('keeps %s private placement quiet', async kind => {
  const { start, upload, box, block, directories, notify } = setup()
  const parent = '20261226000000-ccccccc'
  block.path = '/' + parent + '/' + root + '.sy'
  if (kind === 'encrypted') box.encrypted = true
  else if (kind === 'explicit') upload.extraData = { assetsDirPath: notebook + '/assets' }
  else directories['/data/' + notebook + (kind === 'parent' ? '/' + parent : '')] = [{ name: 'assets' }]
  const request = start({ input: kind === 'local' ? local : fileInput })
  if (kind === 'local') expect(request.decision).toBeUndefined()
  else await request.decision
  await request.finish('assets/other.png')
  expect(upload.validate).toBeUndefined()
  expect(notify).not.toHaveBeenCalled()
})

it('overlaps private directory reads and checks again before each subsequent upload', async () => {
  const { start, block, directories, form, fetch, notify } = setup()
  const parent = '20261226000000-ccccccc'
  block.path = '/' + parent + '/' + root + '.sy'
  const base = '/data/' + notebook
  const nested = base + '/' + parent
  let release!: () => void
  const normal = fetch.getMockImplementation()!
  fetch.mockImplementation(async (route, options) => {
    if (JSON.parse(String(options.body)).path === base) {
      await new Promise<void>(resolve => { release = resolve })
    }
    return normal(route, options)
  })
  const request = start()
  await vi.advanceTimersByTimeAsync(0)
  expect(fetch.mock.calls.map(([, opts]) => JSON.parse(String(opts.body)).path).filter(Boolean)).toEqual([base, nested])
  release()
  await request.decision
  expect(form()?.assetsDirPath).toBe(folder)
  await request.finish()
  fetch.mockImplementation(normal)
  directories[nested] = [{ name: 'ASSETS' }]
  const other = start()
  await other.decision
  expect(form()?.assetsDirPath).toBeUndefined()
  await other.finish()
  expect(notify).not.toHaveBeenCalled()
})

it.each(['closed', 'symlink', 'failed', 'wrong-root', 'stale', 'timeout'])('preserves input on %s', async kind => {
  const { start, editor, block, box, directories, fetch, form, notify } = setup()
  if (kind === 'closed') box.closed = true
  if (kind === 'symlink') directories['/data'] = [{ name: 'assets', isDir: true, isSymlink: true }]
  if (kind === 'failed') fetch.mockRejectedValueOnce(new Error())
  if (kind === 'wrong-root') block.rootID = notebook
  if (kind === 'timeout') fetch.mockImplementationOnce(() => new Promise(() => {}))
  const request = start()
  if (kind === 'timeout') {
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  }
  expect(await request.decision).toEqual({ action: 'replace', input: fileInput })
  if (kind === 'stale') editor.block.rootID = notebook
  expect(form()?.assetsDirPath).toBeUndefined()
  await request.finish()
  expect(notify.mock.calls).toEqual([[skipped]])
})

it.each(['version', 'local', 'handler', 'validate', 'file', 'url', 'field', 'frozen', 'explicit'])(
  'does not take over %s', async kind => {
    const { start, upload, notify } = setup(kind !== 'version')
    if (kind === 'handler') upload.handler = () => null
    if (kind === 'validate') upload.validate = () => true
    if (kind === 'file') upload.file = files => files
    if (kind === 'url') upload.url = '/custom'
    if (kind === 'field') upload.fieldName = 'custom'
    if (kind === 'frozen') Object.freeze(upload)
    if (kind === 'explicit') upload.extraData = { assetsDirPath: 'assets/custom' }
    const before = Object.getOwnPropertyDescriptors(upload)
    const request = start({ input: kind === 'local' ? local : fileInput })
    expect(request.decision).toBeUndefined()
    await request.finish()
    expect(notify.mock.calls).toEqual([[skipped]])
    expect(Object.getOwnPropertyDescriptors(upload)).toEqual(before)
  })

it.each([true, false])('invalidates shared options before substitution, candidate finishes first %s', async first => {
  const { start, editor, form, notify } = setup()
  const a = start()
  await a.decision
  const b = start({ source: 'programmatic', protyle: { ...editor }, input: { kind: 'files', files: [y] } })
  expect(b.decision).toBeUndefined()
  expect(form()?.assetsDirPath).toBeUndefined()
  await (first ? a : b).finish()
  const c = start()
  await c.decision
  expect(form()?.assetsDirPath).toBeUndefined()
  await (first ? b : a).finish()
  await c.finish('', 'canceled')
  expect(notify.mock.calls).toEqual([[skipped]])
  const d = start()
  await d.decision
  expect(form()?.assetsDirPath).toBe(folder)
})

it('does not direct overlapping preflights or reordered and unmarked requests', async () => {
  const { start, form, upload } = setup()
  const a = start()
  const b = start()
  await Promise.all([a.decision, b.decision])
  expect(form()?.assetsDirPath).toBeUndefined()
  await a.finish()
  await b.finish()
  const c = start({ input: { kind: 'files', files: [x, y] } })
  await c.decision
  expect(form([y, x])?.assetsDirPath).toBeUndefined()
  expect(upload.validate).toBeUndefined()
  await c.finish()
  await start().decision
  upload.validate?.([x])
  expect(form()?.assetsDirPath).toBeUndefined()
})

it('rechecks sharing at validation when an unrelated pending editor switches options', async () => {
  const { start, editor, form, upload, notify } = setup()
  const other = { ...editor, options: { ...editor.options, upload: { ...upload } } }
  const background = start({ protyle: other, target: 'background' })
  const request = start()
  await request.decision
  expect(upload.validate).toBeTypeOf('function')
  other.options.upload = upload
  expect(form()?.assetsDirPath).toBeUndefined()
  await request.finish()
  await background.finish()
  expect(notify.mock.calls).toEqual([[skipped]])
})

it('aborts checks on unload without needing a completion callback', async () => {
  const { start, fetch, upload, stop } = setup()
  fetch.mockImplementationOnce(() => new Promise(() => {}))
  const pending = start()
  stop()
  await pending.decision
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  expect(upload.validate).toBeUndefined()
})

it.each(['abort', 'unload', 'filter', 'competing', 'canceled', 'failed'])('restores armed options on %s', async kind => {
  const { start, upload, notify, stop, off, before } = setup()
  const request = start()
  await request.decision
  upload.validate?.([x])
  if (kind === 'abort') request.controller.abort()
  if (kind === 'unload') {
    stop()
    expect(off).toHaveBeenCalledWith('before-upload-assets', before)
  }
  if (kind === 'filter') await Promise.resolve()
  if (kind === 'competing') upload.extraData = { other: 'new' }
  if (kind === 'failed' || kind === 'canceled') await request.finish('', kind)
  expect(upload.validate).toBeUndefined()
  expect(upload.extraData).toEqual(kind === 'competing' ? { other: 'new' } : { custom: 'keep' })
  expect(notify).not.toHaveBeenCalled()
})

it('honors host abort without completion, and preserves another validator', async () => {
  const { start, fetch, upload } = setup()
  fetch.mockImplementationOnce(() => new Promise(() => {}))
  const pending = start()
  pending.controller.abort()
  await pending.decision
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  const request = start()
  await request.decision
  const custom = () => false
  expect(upload.validate).toBeTypeOf('function')
  upload.validate = custom
  await request.finish()
  expect(upload.validate).toBe(custom)
})

it('publishes actual successes, including reuse and partial batches, only for verified editor destinations', async () => {
  const { start, arrived, box } = setup()
  const input = { kind: 'files' as const, files: [x, x, x, y] }
  const request = start({ input })
  await request.decision
  const reused = 'assets/old/x.png'
  request.complete({ requestId: 'test', status: 'partial', input, acceptedInput: input,
    succFiles: [monthly, reused, monthly].map((path, index) => ({ index, path, name: x.name })),
    failedFiles: [{ index: 3, name: x.name, error: 'failed' }] })
  await vi.advanceTimersByTimeAsync(0)
  for (const status of ['failed', 'canceled', 'success'] as const) {
    const upload = start({ input: local })
    await upload.finish(reused, status)
  }
  box.encrypted = true
  await start().finish()
  expect(arrived.mock.calls).toEqual([[[monthly, reused]], [[reused]]])
})

it('recognizes only exact pre-existing regular files on the checked route as reused', async () => {
  const { start, form, notify, directories } = setup()
  directories['/data'] = [{ name: 'assets', isDir: true, isSymlink: false }]
  directories['/data/assets'] = [
    { name: 'a b.png', isDir: false, isSymlink: false },
    { name: 'linked.png', isDir: false, isSymlink: true },
  ]
  for (const path of ['assets/a b.png', 'assets/linked.png', 'assets/old/a b.png', 'assets/a%20b.png']) {
    const request = start()
    await request.decision
    expect(form()?.assetsDirPath).toBe(folder)
    await request.finish(path)
    if (path === 'assets/a b.png') expect(notify).not.toHaveBeenCalled()
  }
  expect(notify.mock.calls).toEqual([[unknown], [unknown], [unknown]])
})

it('uses compacted result indices and original positions, without relying on names', () => {
  const result = {
    status: 'partial' as const, input: { files: [x, x, x, y, x] }, acceptedInput: { files: [x, x, y, x] },
    rejected: [{ index: 0 }], failedFiles: [{ index: 1 }],
    succFiles: [{ index: 2, path: 'assets/old/x.png' }, { index: 0, path: monthly }],
    succMap: { [x.name]: monthly },
  }
  const last = '第4项 &lt;x&gt;.png、第5项 &lt;x&gt;.png）'
  expect(importNotice(result, folder)).toBe(unknown + '（' + last)
  expect(importNotice(result)).toBe(skipped + '（第2项 &lt;x&gt;.png、' + last)
  expect(importNotice({ ...result, succFiles: [] }, folder)).toBe(unknown + '（第2项 &lt;x&gt;.png、' + last)
})

const optedIn = { ...defaults, picker: true, paste: true }
const avif = new File(['a'], 'x.avif', { type: 'image/avif' })

function worker(...results: Outcome[]) {
  const post = vi.fn()
  const terminate = vi.fn()
  let finish!: (result: Outcome) => void
  vi.stubGlobal('Worker', class {
    onmessage!: (message: { data: Outcome }) => void
    terminate = terminate
    postMessage(job: Conversion) {
      post(job)
      finish = data => this.onmessage({ data })
      const result = results.shift()
      if (result) queueMicrotask(() => finish(result))
    }
  })
  return { post, terminate, finish: (result: Outcome) => finish(result) }
}

it('directs the final File identities once, preserving mixed order and repeated names', async () => {
  const { start, form, notify } = setup(true, { ...optedIn, q: 72, save: 15 })
  const { post, terminate } = worker('failed', avif, 'unknown')
  const text = new File(['data'], 'data.txt')
  const request = start({ input: { kind: 'files', files: [x, y, text] } })
  const decision = await request.decision
  if (decision?.action !== 'replace' || decision.input.kind !== 'files') throw new Error()
  const files = decision.input.files
  expect(files[0]).toBe(x)
  expect(files[1]).toBe(avif)
  expect(files[2]).toBe(text)
  expect(post).toHaveBeenCalledTimes(3)
  expect(post.mock.calls[1][0]).toMatchObject({ quality: 72, minimumSaving: 15 })
  expect(terminate).toHaveBeenCalledOnce()
  expect(form(files)?.assetsDirPath).toBe(folder)
  expect(form(files)?.assetsDirPath).toBeUndefined()
  expect(notify.mock.calls[0][0]).toContain('1/2')
})

it.each(['abort', 'unload', 'overlap', 'stale', 'timeout'])('handles %s during conversion', async kind => {
  const { start, stop, form, editor, notify } = setup(true, optedIn)
  const { post, terminate, finish } = worker()
  const request = start()
  await vi.advanceTimersByTimeAsync(0)
  expect(post).toHaveBeenCalledOnce()
  if (kind === 'unload') stop()
  else if (kind === 'abort') request.controller.abort()
  else if (kind === 'timeout') await vi.advanceTimersByTimeAsync(3001)
  else {
    if (kind === 'overlap') expect(start().decision).toBeUndefined()
    if (kind === 'stale') editor.block.rootID = notebook
    finish(avif)
  }
  expect(await request.decision).toEqual(kind === 'abort' ? { action: 'cancel' } : { action: 'replace', input: fileInput })
  expect(terminate).toHaveBeenCalledOnce()
  expect(form()?.assetsDirPath).toBe(kind === 'timeout' ? folder : undefined)
  if (kind === 'timeout') expect(notify.mock.calls[0][0]).toContain('超时')
  else expect(notify).not.toHaveBeenCalled()
})

it('converts desktop pastes independently of monthly filing', async () => {
  const { start, form, upload, notify, arrived, fetch } = setup(true, optedIn, false, { monthly: false })
  worker(avif)
  const request = start()
  const decision = await request.decision
  expect(decision?.action === 'replace' && decision.input.files[0]).toBe(avif)
  expect(upload.validate).toBeUndefined()
  expect(form([avif])).toEqual({ custom: 'keep' })
  await request.finish('assets/x.avif')
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).path)).not.toContain('/data')
  expect(notify).toHaveBeenCalledOnce()
  expect(arrived).toHaveBeenCalledWith(['assets/x.avif'])
})

it.each(['paste', 'file-picker'] as const)('converts mobile editor %s without placement or monthly notices', async source => {
  const { start, form, notify, arrived } = setup(true, optedIn, true)
  const { post } = worker(avif)
  const request = start({ source, allowedInputKinds: ['files'], requiredFileCount: 1 })
  const decision = await request.decision
  expect(post).toHaveBeenCalledOnce()
  expect(decision?.action === 'replace' && decision.input.files[0]).toBe(avif)
  expect(form([avif])).toEqual({ custom: 'keep' })
  await request.finish('assets/x.avif')
  expect(notify).toHaveBeenCalledOnce()
  expect(arrived).not.toHaveBeenCalled()
})

it('leaves constrained multi-file pickers, drop, paths and non-editor requests native on mobile', async () => {
  const { start, fetch, notify } = setup(true, optedIn, true)
  const { post } = worker()
  const bypass: Partial<Detail>[] = [
    { source: 'file-picker', requiredFileCount: 2, input: { kind: 'files', files: [x, y] } },
    { source: 'drop' }, { source: 'paste', input: local }, { target: 'background' },
    { allowedInputKinds: ['local-files'] }, { requiredFileCount: 2 },
  ]
  for (const overrides of bypass) {
    const request = start(overrides)
    expect(request.decision).toBeUndefined()
    await request.finish()
  }
  expect(fetch).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

it.each(['private', 'custom', 'unknown', 'desktop-picker', 'drop', 'accept', 'unsupported'])('skips conversion for %s', async kind => {
  const { start, box, upload, fetch } = setup(kind !== 'unsupported', optedIn)
  const { post } = worker()
  if (kind === 'private') box.encrypted = true
  if (kind === 'custom') upload.extraData = { assetsDirPath: 'assets/elsewhere' }
  if (kind === 'unknown') fetch.mockRejectedValueOnce(new Error())
  if (kind === 'accept') upload.accept = '.png'
  const request = start({ source: kind === 'drop' ? 'drop' : kind === 'desktop-picker' ? 'file-picker' : 'paste' })
  await request.decision
  expect(post).not.toHaveBeenCalled()
})

it('keeps monthly filing if the worker cannot start', async () => {
  const { start, form } = setup(true, optedIn)
  vi.stubGlobal('Worker', undefined)
  expect(await start().decision).toEqual({ action: 'replace', input: fileInput })
  expect(form()?.assetsDirPath).toBe(folder)
})

it('keeps completed selections when the remainder times out', async () => {
  const { start, form } = setup(true, optedIn)
  const { post } = worker(avif)
  const request = start({ input: { kind: 'files', files: [x, y] } })
  await vi.advanceTimersByTimeAsync(3001)
  expect(post).toHaveBeenCalledTimes(2)
  const decision = await request.decision
  if (decision?.action !== 'replace' || decision.input.kind !== 'files') throw new Error()
  expect(decision.input.files[0]).toBe(avif)
  expect(decision.input.files[1]).toBe(y)
  expect(form(decision.input.files)?.assetsDirPath).toBe(folder)
})
