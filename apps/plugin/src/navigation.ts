import { openTab, showMessage, type App } from 'siyuan'
import type { Asset } from './assets'
import { raster } from './workspace'

const supported = new Set([...raster, 'pdf', 'mp4', 'webm', 'mp3', 'wav', 'ogg'])

export function openFile(app: App, file: Asset) {
  if (!file.local || !supported.has(file.ext)) return
  const path = file.path.split('/').map(encodeURIComponent).join('/')
  return openTab({ app, ...(file.ext === 'pdf' ? { pdf: { path } } : { asset: { path } }) })
}

export async function openLocation(app: App, id: string) {
  try {
    await openTab({ app, doc: { id, action: ['cb-get-hl', 'cb-get-context'] } })
  } catch {
    showMessage('无法打开该索引位置，请刷新后重试。', 3000, 'error')
  }
}
