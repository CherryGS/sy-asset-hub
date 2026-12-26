import { useContext, useLayoutEffect, useState } from 'react'
import type { Asset } from '../assets'
import { t } from '../i18n'
import { libraryMarker } from './address'
import type { NightImages } from './display'
import { LibraryFilters } from './useNightFilter'

export function NightMenu({ file, close }: { file: Asset; close: () => void }) {
  const subscribe = useContext(LibraryFilters)
  const [action, setAction] = useState<ReturnType<NightImages['action']>>()
  const { path, local, category, unavailable } = file
  const eligible = local && category === '图片' && !unavailable
  useLayoutEffect(() => {
    if (!subscribe || !eligible) return
    const marker = libraryMarker(path, location.origin)
    if (!marker) return
    let opening = true
    return subscribe(images => {
      setAction(images?.action(marker, opening))
      opening = false
    })
  }, [subscribe, path, eligible])
  if (!eligible || !action) return null
  return <div className="night-menu" role="group" aria-label={action.label}>
    <small>{t('夜间图片滤镜', 'Night image filter')}</small>
    <div>{action.choices.map(choice =>
      <button key={choice.label} aria-pressed={choice.checked} onClick={() => {
        if (action.current()) choice.apply()
        close()
      }}>{choice.label}</button>
    )}</div>
  </div>
}
