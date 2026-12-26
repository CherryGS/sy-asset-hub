import { safeSegment } from './assets'

const id = /^\d{14}-[a-z0-9]{7}$/

export function reference(raw: string | null) {
  if (!raw || !raw.startsWith('assets/')) return
  const [path, query, extra] = raw.split('#', 1)[0].split('?')
  if (extra !== undefined || path.trim() !== path || (query && /;|%(?![\da-f]{2})/i.test(query.replaceAll('&amp;', '&')))) return
  const params = new URLSearchParams(query?.replaceAll('&amp;', '&'))
  const box = params.get('box')
  if (box !== null && !id.test(box)) return
  if ([...params.keys()].filter(key => key.toLowerCase() === 'box').length !== Number(box !== null)) return
  const parts = path.split('/')
  if (parts.length > 128 || !parts.every(safeSegment)) return
  try {
    const decoded = parts.map(decodeURIComponent)
    if (!decoded.every(part => safeSegment(part) && !/[?#\r\n\t]|%[\da-f]{2}/i.test(part))) return
    return { path, decoded: decoded.join('/'), box }
  } catch {
    return
  }
}
