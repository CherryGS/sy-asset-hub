import { afterEach, expect, it, vi } from 'vitest'
import { catalog } from './assets'
import { previewContent, previewKind } from './previewContent'

const file = (ext: string, size = 10) => catalog([{ path: 'assets/a b/样例.' + ext, local: true, size }], [])[0]
const signal = new AbortController().signal
afterEach(() => vi.unstubAllGlobals())

it('does not read unsupported, unmeasured, remote or oversized files', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  for (const input of [file('svg'), file('zip'), file('docx'), file('txt', 0),
    { ...file('mp4'), local: false }, { ...file('pdf'), size: undefined },
    file('png', 6 * 1024 ** 2), file('pdf', 9 * 1024 ** 2), file('mp3', 17 * 1024 ** 2),
    file('ts', 3 * 1024 ** 2)]) {
    expect(await previewContent(input, signal)).toBeUndefined()
  }
  expect(fetch).not.toHaveBeenCalled()
})

it('reads the exact enumerated file and preserves its media type', async () => {
  const fetch = vi.fn(async () => new Response(new Uint8Array(10)))
  vi.stubGlobal('fetch', fetch)
  for (const [ext, kind, mime] of [['gif', 'image', 'image/gif'], ['mp4', 'video', 'video/mp4'], ['wav', 'audio', 'audio/wav']]) {
    const input = file(ext)
    expect(previewKind(input)).toBe(kind)
    const result = await previewContent(input, signal)
    expect(result && 'blob' in result && result.blob.type).toBe(mime)
    expect(fetch).toHaveBeenCalledWith('/api/file/getFile', expect.objectContaining({
      signal, body: JSON.stringify({ path: '/data/' + input.path }),
    }))
  }
  expect((await previewContent(file('pdf'), signal))?.kind).toBe('pdf')
})

it('stops on a UTF-8 boundary, preserves literal markup and cancels the remaining stream', async () => {
  const text = '<h1>literal</h1>'.padEnd(65535, 'a')
  const raw = new TextEncoder().encode(text + '好')
  const cancel = vi.fn()
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(raw) }, cancel,
  })))
  expect(await previewContent(file('html', raw.length), signal)).toEqual({ kind: 'text', text, truncated: true })
  expect(cancel).toHaveBeenCalledOnce()
})

it('rejects binary text, unsafe paths and incomplete or changed files', async () => {
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(10)))
  for (const input of [file('txt'), file('mp4', 8), file('pdf', 11), { ...file('png'), path: 'assets/../x.png' }]) {
    await expect(previewContent(input, signal)).rejects.toThrow()
  }
})
