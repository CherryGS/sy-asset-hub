import { createContext } from 'react'

export const ThumbnailQueue = createContext<ReturnType<typeof thumbnailQueue> | undefined>(undefined)

// Match the centered object-fit: cover crop at twice the 24px icon size.
// Retain only this small, unfiltered frame. The mounted image applies night
// preferences, and previews independently load the original (including animation).
export function thumbnailFrame(image: HTMLImageElement) {
  const width = image.naturalWidth, height = image.naturalHeight
  const side = Math.min(width, height)
  if (!side) return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 48
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return
  try {
    context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 48, 48)
    const url = canvas.toDataURL()
    if (url.startsWith('data:image/png;')) return url
  } catch { /* The decoded original is still usable for this mount. */ }
}

// A 24px icon may require decoding a multi-megapixel original. Only start
// work for rows still visible when this list settles, two images at a time.
export function thumbnailQueue() {
  const waiting = new Set<() => Promise<void>>()
  const frames = new Map<string, string>()
  let resume: number | undefined
  let running = 0

  function pump() {
    while (resume === undefined && running < 2 && waiting.size) {
      const load = waiting.values().next().value!
      waiting.delete(load)
      running++
      void load().finally(() => {
        running--
        pump()
      })
    }
  }

  return {
    peek(key: string) {
      return frames.get(key)
    },
    remember(key: string, frame: string) {
      // Refresh recency on committed hits. An evicted frame can still be
      // displayed by an already mounted row without keeping a blob URL alive.
      frames.delete(key)
      frames.set(key, frame)
      if (frames.size > 256) frames.delete(frames.keys().next().value!)
    },
    schedule(load: () => Promise<void>) {
      waiting.add(load)
      pump()
      return () => waiting.delete(load)
    },
    pause() {
      window.clearTimeout(resume)
      resume = window.setTimeout(() => {
        resume = undefined
        pump()
      }, 100)
    },
    clear() {
      window.clearTimeout(resume)
      resume = undefined
      waiting.clear()
      frames.clear()
    },
  }
}
