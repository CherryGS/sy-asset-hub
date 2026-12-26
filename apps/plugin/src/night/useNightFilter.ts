import { createContext, useCallback, useContext } from 'react'
import { libraryMarker } from './address'
import type { NightLibrary } from './connect'

export const LibraryFilters = createContext<NightLibrary | undefined>(undefined)

// Register only mounted images. React releases the ref on replacement or
// unmount, including when virtual rows leave the viewport.
export function useNightFilter(path: string, enlarged = false) {
  const subscribe = useContext(LibraryFilters)
  return useCallback((image: HTMLImageElement | null) => {
    if (!image || !subscribe) return
    const marker = libraryMarker(path, location.origin)
    if (!marker) return
    const unsubscribe = subscribe(images => {
      const filter = images?.filter(marker, enlarged)
      if (filter) image.style.setProperty('--night-filter', filter)
      else image.style.removeProperty('--night-filter')
    })
    return () => {
      unsubscribe()
      image.style.removeProperty('--night-filter')
    }
  }, [subscribe, path, enlarged])
}
