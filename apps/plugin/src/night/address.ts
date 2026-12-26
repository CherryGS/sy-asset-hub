import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { safeSegment } from '../assets'

export const markerDirectory = 'night-image-dimming/v1'

export function addressKey(source: string, origin: string): string | undefined {
  try {
    // Resolve SiYuan paths from the workspace root. Reject traversal before
    // URL parsing can normalize it into an apparently valid asset address.
    const rawPath = source.trim().split(/[?#]/, 1)[0]!
    if (rawPath.includes('\\') || /[\r\n\t]/.test(source) || /%2f/i.test(rawPath)
        || decodeURIComponent(rawPath).split('/').includes('..')) return
    const url = new URL(source, origin + '/')
    if (url.origin !== origin || !/^https?:$/.test(url.protocol) || url.username || url.password) return

    const path = decodeURIComponent(url.pathname).slice(1)
    if (!path.startsWith('assets/') || !path.split('/').every(safeSegment)) return

    // URLSearchParams repairs malformed escapes. Verify the encoding first
    // so an unreadable box id cannot silently alias another preference.
    decodeURIComponent(url.search)
    const boxes = url.searchParams.getAll('box')
    const box = boxes[0] ?? null
    if (box !== null && (!box.trim() || boxes.some(value => value !== box))) return
    return JSON.stringify([path, box])
  } catch {
    return
  }
}

// The host assembles image submenus synchronously, including over HTTP
// where crypto.subtle may be unavailable.
export function markerName(source: string, origin: string): string | undefined {
  const key = addressKey(source, origin)
  return key && bytesToHex(sha256(utf8ToBytes(key))) + '.dim'
}

// Preserve literal %, # and ? in managed paths when matching the editor's
// unqualified display address. Library blob URLs carry no path information.
export function libraryMarker(path: string, origin: string) {
  const parts = path.split('/')
  if (parts[0] !== 'assets' || !parts.every(safeSegment)) return
  try {
    return markerName(parts.map(encodeURIComponent).join('/'), origin)
  } catch {
    return
  }
}
