import type { Asset } from './assets'
import { canPreview, imageBlob, localBytes } from './workspace'

const MiB = 1024 ** 2
const excerptLimit = 64 * 1024
const media = new Map([
  ['mp4', 'video/mp4'], ['webm', 'video/webm'], ['mov', 'video/quicktime'], ['m4v', 'video/mp4'],
  ['mp3', 'audio/mpeg'], ['aac', 'audio/aac'], ['m4a', 'audio/mp4'], ['wav', 'audio/wav'],
  ['flac', 'audio/flac'], ['ogg', 'audio/ogg'], ['opus', 'audio/ogg'],
])

export function previewKind(file: Asset) {
  if (!file.local || !Number.isSafeInteger(file.size) || !file.size || file.size < 0) return
  if (canPreview(file)) return 'image'
  if (file.ext === 'pdf' && file.size <= 8 * MiB) return 'pdf'
  if (media.has(file.ext) && file.size <= 16 * MiB) return file.category === '视频' ? 'video' : 'audio'
  if (file.category === '代码与文本' && file.size <= 2 * MiB) return 'text'
}

type Content = { kind: 'image' | 'video' | 'audio'; blob: Blob }
  | { kind: 'pdf'; data: Uint8Array }
  | { kind: 'text'; text: string; truncated: boolean }

export async function previewContent(file: Asset, signal: AbortSignal): Promise<Content | undefined> {
  const kind = previewKind(file)
  if (!kind) return
  const { path, size, ext } = file
  if (kind === 'image') return { kind, blob: await imageBlob(path, size!, ext, signal) }
  const data = await localBytes(path, size!, signal, kind === 'text' ? excerptLimit : size)
  if (kind === 'pdf') return { kind, data }
  if (kind === 'text') {
    const truncated = size! > data.length
    // Leave a split trailing character out of an excerpt. Never interpret markup.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data, { stream: truncated })
    if (text.includes('\0')) throw new Error()
    return { kind, text, truncated }
  }
  return { kind, blob: new Blob([data], { type: media.get(ext) }) }
}
