import { memo, useLayoutEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, FileImage, SkipForward, X } from 'lucide-react'
import type { ResourceAction } from './avif/action'
import type { BatchRow, BatchStart, BatchState } from './avif/batch'
import { t } from './i18n'

export type LibraryConversion = {
  resource: ResourceAction
  batch: BatchStart
  enabled: () => boolean
  subscribe: (notify: () => void) => () => void
}

function label(status: BatchRow['status']) {
  switch (status) {
    case 'checking': return t('检查中', 'Checking')
    case 'ready': return t('待转换', 'Ready')
    case 'running': return t('处理中', 'Processing')
    case 'success': return t('已转换', 'Converted')
    case 'skipped': return t('跳过', 'Skipped')
    case 'failed': return t('失败', 'Failed')
    case 'uncertain': return t('待核实', 'Unconfirmed')
  }
}

const BatchItem = memo(function BatchItem(row: BatchRow) {
  const Icon = row.status === 'success' ? CircleCheck
    : row.status === 'failed' || row.status === 'uncertain' ? CircleAlert
      : row.status === 'skipped' ? SkipForward : FileImage
  return <li data-status={row.status}>
    <Icon aria-hidden />
    <div>
      <div className="batch-path">{row.path}</div>
      {row.message && <p>{row.message}</p>}
      {row.destination && <p>→ {row.destination}</p>}
    </div>
    <strong>{label(row.status)}</strong>
  </li>
})

export function BatchDialog({ paths, start, close }: { paths: string[]; start: BatchStart; close: () => void }) {
  const [state, setState] = useState<BatchState>()
  const controller = useRef<ReturnType<BatchStart> | undefined>(undefined)
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const phase = state?.phase ?? 'checking'
  const running = phase === 'running'
  useLayoutEffect(() => {
    const owner = panel.current!.getRootNode() as ShadowRoot | Document
    const previous = owner.activeElement
    const session = start(paths, setState)
    controller.current = session
    return () => {
      session.cancel()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [paths, start])
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true })
    if (list.current) list.current.scrollTop = 0
  }, [phase])

  const title = phase === 'done' ? t('AVIF 转换结果', 'AVIF conversion results') : t('批量转换为 AVIF', 'Batch convert to AVIF')
  const rows = state?.rows ?? []
  const counts = new Map<BatchRow['status'], number>()
  for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1)
  const ready = counts.get('ready') ?? 0
  return <div className="migration-layer">
    <div ref={panel} className="popup batch-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          if (!running) close()
        }
        if (event.key !== 'Tab') return
        const stops = Array.from(panel.current!.querySelectorAll<HTMLElement>('button:enabled,[tabindex="0"]'))
        const current = stops.indexOf(event.target as HTMLElement)
        if (current === -1 || (event.shiftKey ? current === 0 : current === stops.length - 1)) {
          event.preventDefault()
          const next = event.shiftKey ? stops.at(-1) : stops[0]
          next?.focus()
        }
      }}>
      <header>{title}{!running && <button aria-label={t('关闭窗口', 'Close dialog')} onClick={close}><X /></button>}</header>
      <div className="batch-counts" role="status">
        <strong>{t(`已选 ${paths.length} 项`, `Selected ${paths.length}`)}</strong>
        {[...counts].map(([status, n]) => <span data-status={status} key={status}>{label(status)} {n}</span>)}
      </div>
      {state?.message && <div className="batch-message" aria-live="polite">{state.message}</div>}
      {state?.phase === 'review' && <div className="batch-note">
        {t(`有损压缩，质量 ${state.quality}。仅上传更小的 AVIF，替换整个工作空间内符合条件的引用。`,
          `Lossy compression at quality ${state.quality}. Only smaller AVIF files will be uploaded. Eligible references across the workspace will be replaced.`)}
        <p>{t('保留原图，总占用可能增加。中断或失败可能导致部分引用已替换，或留下未使用的 AVIF。',
          'Originals stay, so total storage may increase. An interruption or failure may leave partial updates or unused AVIF files.')}</p>
      </div>}
      {state?.warnings?.length ? <div className="batch-warnings" role="alert">{state.warnings.join(' · ')}</div> : null}
      {(running || phase === 'checking') && <progress max={1} value={state?.progress} aria-label={title} />}
      {!!rows.length && <ul ref={list} className="batch-list" tabIndex={0} aria-label={t('文件详情', 'File details')}>
        {rows.map(row => <BatchItem key={row.path} {...row} />)}
      </ul>}
      {!running && <div className="migration-actions">
        <button onClick={close}>{phase === 'done' ? t('关闭', 'Close') : t('取消', 'Cancel')}</button>
        {phase === 'review' && ready > 0 && <button className="confirm" onClick={() => controller.current?.confirm()}>
          {t(`转换 ${ready} 张图片`, `Convert ${ready} ${ready === 1 ? 'image' : 'images'}`)}</button>}
      </div>}
    </div>
  </div>
}
