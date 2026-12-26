import { t } from './browserMessages'
import { confirm, openTab, showMessage, type App } from 'siyuan'
import type { Asset } from './assets'
import { raster } from './workspace'
import { prepareLocation } from './locate'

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
    confirm(t('jump'), t('jumpConfirm'),
      () => resolve(true), () => resolve(false), false, undefined, t('jump'))
  }))
  if (signal.aborted || !ready) return
  if (ready !== true) return showMessage(ready, 3000, 'error')
  try {
    await openTab({ app, doc: { id, action: ['cb-get-hl', 'cb-get-context'] } })
  } catch {
    if (!signal.aborted) showMessage(t('missingLocation'), 3000, 'error')
  }
}
