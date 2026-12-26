import { createContext } from 'react'

export const ThumbnailQueue = createContext<ReturnType<typeof thumbnailQueue> | undefined>(undefined)

// A 24px icon may require decoding a multi-megapixel original. Only start
// work for rows still visible when this list settles, two images at a time.
export function thumbnailQueue() {
  const waiting = new Set<() => Promise<void>>()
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
    },
  }
}
