import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Asset } from './assets'
import { filterLabel, t } from './browserMessages'
import { Preview } from './Preview'
import type { viewingSequence } from './rows'
import type { SizeQueue } from './sizes'

export type Sequence = NonNullable<ReturnType<typeof viewingSequence>> & { fallback?: boolean }

type ViewerProps = {
  sequence: Sequence
  inventory: ReadonlyMap<string, Asset>
  sizes: SizeQueue
  close: (path: string) => void
  open: (file: Asset) => void
}

function ViewerFile({ file, sizes, open, fallback }: Pick<ViewerProps, 'sizes' | 'open'> & { file: Asset; fallback: boolean }) {
  const [info, setInfo] = useState<Asset>()
  useEffect(() => {
    let current = true
    void sizes.resolve(file).then(result => { if (current) setInfo(result) })
    return () => { current = false }
  }, [file, sizes])
  if (!info) return <p>{t('reading')}</p>
  return <Preview file={info} open={() => open(info)} fallback={fallback} />
}

export function FileViewer({ sequence, inventory, sizes, close, open }: ViewerProps) {
  const panel = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(sequence.index)
  const [fallback, setFallback] = useState(!!sequence.fallback)
  const path = sequence.order[index]
  const file = inventory.get(path)
  const last = sequence.order.length - 1
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true })
  }, [index])

  function step(delta: number) {
    if (index + delta >= 0 && index + delta <= last) setFallback(false)
    setIndex(i => Math.min(last, Math.max(0, i + delta)))
  }
  return <div className="viewer" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('viewer')}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close(path)
      } else if (event.key === 'Tab') {
        const stops = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled,[tabindex="0"]')
        const first = stops[0], end = stops[stops.length - 1]
        if (event.target === event.currentTarget || event.target === (event.shiftKey ? first : end)) {
          event.preventDefault()
          const target = event.shiftKey ? end : first
          target.focus()
        }
      } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
        !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault()
        event.stopPropagation()
        step(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }}>
    <header>
      <span>{t(sequence.selectedOnly ? 'selectedScope' : 'listScope')}</span>
      <div className="viewer-controls">
        <button aria-label={t('prevFile')} title={t('prevFile') + ' (←)'} disabled={!index} onClick={() => step(-1)}><ChevronLeft /></button>
        <span role="status" title={path}>{index + 1} / {last + 1}</span>
        <button aria-label={t('nextFile')} title={t('nextFile') + ' (→)'} disabled={index === last} onClick={() => step(1)}><ChevronRight /></button>
      </div>
      <button aria-label={t('closeViewer')} title={t('closeViewer') + ' (Esc)'} onClick={() => close(path)}><X /></button>
    </header>
    <div className="preview">
      {file && !file.unavailable
        ? <ViewerFile key={path} file={file} sizes={sizes} fallback={fallback} open={info => { close(path); open(info) }} />
        : <p>{path} · {file?.unavailable ? filterLabel(file.unavailable) : t('previewError')}</p>}
    </div>
  </div>
}
