import { confirm, openTab, showMessage, type App } from 'siyuan'
import type { Asset } from './assets'
import { raster } from './workspace'
import { missingLocation, prepareLocation } from './locate'

const supported = new Set([...raster, 'pdf', 'mp4', 'webm', 'mp3', 'wav', 'ogg'])

export function canOpen(file: Asset) {
  return file.local && supported.has(file.ext)
}

export function openFile(app: App, file: Asset) {
  if (!canOpen(file)) return
  const path = file.path.split('/').map(encodeURIComponent).join('/')
  return openTab({ app, ...(file.ext === 'pdf' ? { pdf: { path } } : { asset: { path } }) })
}

export async function openLocation(app: App, id: string, box: string, signal: AbortSignal) {
  const ready = await prepareLocation(id, box, signal, () => new Promise<boolean>(resolve => {
    confirm('打开笔记本并跳转', '笔记本已关闭。要在思源中打开它并跳转到引用位置吗？',
      () => resolve(true), () => resolve(false), false, undefined, '打开笔记本并跳转')
  }))
  if (signal.aborted || !ready) return
  if (ready !== true) return showMessage(ready, 3000, 'error')
  try {
    await openTab({ app, doc: { id, action: ['cb-get-hl', 'cb-get-context'] } })
  } catch {
    if (!signal.aborted) showMessage(missingLocation, 3000, 'error')
  }
}
