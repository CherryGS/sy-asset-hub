import { t } from './usageMessages'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Database as DatabaseIcon, FileText, LoaderCircle, X } from 'lucide-react'
import type { Asset, BlockLocation, Database } from './assets'
import { date, excerptText } from './format'
import { checking, displayCount, duplicateLabel } from './observations'
import type { Observation, UsageScope, UsageSnapshot } from './usage'

type StatusProps = { state: UsageSnapshot; cancel: () => void }

export function Elapsed({ started }: { started: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - started) / 1000))
  return <time title={t('elapsed')} aria-live="off">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>
}

function progressText({ progress, scope, status }: UsageSnapshot) {
  if (status === 'canceling') return t('canceling')
  if (!progress || !scope) return t('checking')
  const { phase, count } = progress
  if (phase === 'sizes' || phase === 'compare' || phase === 'verification') return t(phase, { count })
  if (phase === 'discovery') return t('discovery', { scope: t(scope) })
  if (phase === 'inventory') return count ? t('inventory', { count }) : t('scanning')
  if (phase === 'notebooks') return t('notebooks')
  return scope === 'current' ? t('lookup', { scope: t(scope) }) : t('batchLookup', { scope: t(scope), count })
}

export function ProgressPanel({ active, children }: { active: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = panel.current
    const anchor = node?.closest('footer, .migration-layer')
    if (!node?.showPopover || !anchor || !active) return
    // SiYuan displays a blocking progress scrim during scans and reference rewrites.
    // Keep only our own cancel control reachable without modifying host dialogs.
    const doc = node.ownerDocument
    const view = doc.defaultView!
    const reset = () => {
      if (!node.hasAttribute('popover')) return
      if (node.matches(':popover-open')) node.hidePopover()
      node.removeAttribute('popover')
      node.style.removeProperty('right')
      node.style.removeProperty('bottom')
    }
    const sync = () => {
      const rect = anchor.getBoundingClientRect()
      if (!rect.width || !rect.height || !doc.querySelector('#progress .b3-dialog__scrim--progress')) return reset()
      node.style.right = Math.max(6, view.innerWidth - rect.right + 6) + 'px'
      node.style.bottom = Math.max(6, view.innerHeight - rect.bottom) + 'px'
      if (!node.matches(':popover-open')) {
        node.popover = 'manual'
        try { node.showPopover() } catch { reset() }
      }
    }
    const dialogs = new MutationObserver(sync)
    const bounds = new ResizeObserver(sync)
    dialogs.observe(doc.body, { childList: true })
    bounds.observe(anchor)
    sync()
    return () => {
      dialogs.disconnect()
      bounds.disconnect()
      reset()
    }
  }, [active])
  return <div ref={panel} className="check-progress" role="status">
    <LoaderCircle />
    {children}
  </div>
}

export function CheckProgress({ state, cancel }: StatusProps) {
  const stopping = state.status === 'canceling'
  return <ProgressPanel active={state.progress?.phase === 'lookup'}>
    <span>{progressText(state)}</span>
    {state.progress && <Elapsed started={state.progress.started} />}
    <button disabled={stopping} onClick={cancel}>{t('cancel')}</button>
  </ProgressPanel>
}

export function CheckMenu({ state, current, size, total, partial, start, cancel }: StatusProps & {
  current?: Asset; size: number; total: number; partial: boolean
  start: (scope: UsageScope) => void
}) {
  if (checking(state)) return <div className="popup check-menu"><CheckProgress state={state} cancel={cancel} /></div>
  return <div className="popup check-menu">
    <small>{t('references')}</small>
    <button disabled={!current} title={current?.path} onClick={() => start('current')}>
      {t('current')}<small>{current?.label || t('noSelection')}</small>
    </button>
    <button disabled={!size} onClick={() => start('selected')}>{t('selected')}<small>{t('selectedCount', { size })}</small></button>
    <button onClick={() => start('all')} title={t('allTip')}>
      {t('all')}<small>{partial ? t('rescan') : t('unfiltered', { total })}</small>
    </button>
    <small>{t('workspace')}</small>
    <button onClick={() => start('quick')}>{t('quick')}<small>{t('open')}</small></button>
    <button onClick={() => start('full')}>{t('full')}<small>{t('includeClosed')}</small></button>
    <button onClick={() => start('combined')}>{t('combinedCheck')}<small>{t('all')}</small></button>
    <p>{t('scopeTip')}</p>
    <button onClick={() => start('duplicates')}>{t('duplicates')}<small>{t('local')}</small></button>
  </div>
}

function summarize(state: UsageSnapshot) {
  let complete = 0
  const excluded = new Set<string>(state.discovery?.excluded)
  const reasons = new Map<string, string[]>()
  for (const path of state.paths) {
    const item = state.latest.get(path)
    if (!item || item.historical) continue
    if (item.complete) complete++
    for (const book of item.excluded) excluded.add(book)
    for (const reason of item.issues) {
      const list = reasons.get(reason) ?? []
      list.push(item.path)
      reasons.set(reason, list)
    }
  }
  return { complete, excluded, reasons }
}

// Closed native details still mount children. Defer the work until expansion.
export function Disclosure({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{summary}</summary>
    {open && children}
  </details>
}

export function ReferenceRows<T>({ items, children }: { items: T[]; children: (item: T, index: number) => ReactNode }) {
  const [limit, setLimit] = useState(50)
  return <>
    {items.slice(0, limit).map(children)}
    {limit < items.length && <button className="more-references" onClick={() => setLimit(limit + 50)}>
      {t('more', { remaining: items.length - limit })}
    </button>}
  </>
}

export function DuplicateSummary({ report, close, show }: {
  report: NonNullable<UsageSnapshot['duplicates']>; close: () => void; show: () => void
}) {
  return <div className="popup check-summary" role="dialog" aria-label={t('duplicateDetails')}>
    <header>{t('duplicateDetails')}<button aria-label={t('close')} onClick={close}><X /></button></header>
    <strong>{duplicateLabel(report)}</strong>
    <p>{t('inventorySummary', { total: report.total })}</p>
    {report.canceled && <p>{t('stopped')}</p>}
    {!!report.gaps.length && <Disclosure summary={t('reasons', { count: report.gaps.length })}>
      <ReferenceRows items={report.gaps}>{(reason, i) => <small key={i}>{reason}</small>}</ReferenceRows>
    </Disclosure>}
    <button className="reapply" onClick={show}>{t('showDuplicates')}<ArrowUpRight /></button>
  </div>
}

export function CheckSummary({ state, close }: { state: UsageSnapshot; close: () => void }) {
  const { complete, excluded, reasons } = useMemo(() => summarize(state), [state])
  return <div className="popup check-summary" role="dialog" aria-label={t('details')}>
    <header>{t('details')}<button aria-label={t('close')} onClick={close}><X /></button></header>
    <strong>{state.scope && t(state.scope)} · {state.status === 'canceled' ? t('canceled') : t('finished')}</strong>
    {state.discovery && <>
      <p>{state.scope === 'quick' ? t('quickScope') : t('fullScope')}</p>
      <p>{t('candidates', { candidates: state.discovery.candidates, missing: state.discovery.missing })}</p>
      {!!state.discovery.unresolved.length && <Disclosure summary={t('unknown', { count: state.discovery.unresolved.length })}>
        <ReferenceRows items={state.discovery.unresolved}>{path => <small key={path}>{path}</small>}</ReferenceRows>
      </Disclosure>}
    </>}
    <p>{date(state.time)} · {t('coverage', { complete, incomplete: state.paths.length - complete })}</p>
    {state.issues.filter(reason => !reasons.has(reason)).map(reason => <p key={reason}>{reason}</p>)}
    {[...reasons].map(([reason, paths]) => <Disclosure key={reason} summary={t('reason', { reason, count: paths.length })}>
      <ReferenceRows items={paths}>{path => <small key={path}>{path}</small>}</ReferenceRows>
    </Disclosure>)}
    {!!excluded.size && <p>{t('excluded', { names: [...excluded].join(t('separator')) })}</p>}
    {state.memoryOnly && <p>{t('memory')}</p>}
    <p>{t('snapshot')}</p>
  </div>
}

export type LookupContext = {
  state: UsageSnapshot
  databases: ReadonlyMap<string, Database>
  docs: ReadonlyMap<string, BlockLocation>
  jump: (id: string, box: string) => void
}

function linkKind(kind: string) {
  switch (kind) {
    case '正文':
    case '题头图':
    case '线索':
    case '嵌入位置':
    case '嵌入文档':
      return t(kind)
    default:
      return kind
  }
}

type Link = { target: string; kind: string; excerpt?: string }

export function DocumentLinks({ name, path, closed, disabled, links, open }: {
  name: string; path: string; closed?: boolean; disabled?: boolean; links: Link[]; open: (target: string) => void
}) {
  const multiple = links.length > 1
  const heading = <>
    <FileText />
    <span className="reference-text">
      <span className="reference-title"><strong>{name}</strong>
        <small>{multiple ? t('hits', { count: links.length }) : linkKind(links[0].kind)}</small>
      </span>
      {path && <small>{path}</small>}
      {!multiple && links[0].excerpt && <span className="excerpt">{links[0].excerpt}</span>}
      {closed && <small>{t('closed')}</small>}
    </span>
  </>
  return <>
    {multiple && <div className="reference-row">{heading}</div>}
    <ReferenceRows items={links}>{({ kind, target, excerpt }, i) =>
      <button key={i} className={multiple ? 'reference-hit' : 'reference-row'}
        title={[path, name, linkKind(kind), excerpt, target].filter(Boolean).join('\n')}
        disabled={!target || disabled} onClick={() => open(target)}>
        {multiple ? <><small>{i + 1}</small><span>{excerpt || linkKind(kind)}</span>
          {excerpt && kind !== '正文' && kind !== '线索' && <small>{linkKind(kind)}</small>}</> : heading}
        <ArrowUpRight />
      </button>}</ReferenceRows>
  </>
}

export function DatabaseRow({ name, detail, title }: { name: string; detail: string; title: string }) {
  return <div className="reference-row" title={title}>
    <DatabaseIcon />
    <span className="reference-text">
      <span className="reference-title"><strong>{name}</strong><small>{t('database')}</small></span>
      <small>{detail}</small>
    </span>
  </div>
}

type Owner = { notebook: string; rootID: string }
function Targets({ context, owner, links }: { context: LookupContext; owner: Owner; links: Link[] }) {
  const book = context.state.notebooks.get(owner.notebook)
  const doc = context.docs.get(owner.rootID)
  const name = doc?.title || doc?.hpath?.split('/').at(-1) || owner.rootID
  const path = [book?.name || owner.notebook, doc?.hpath?.slice(0, doc.hpath.lastIndexOf('/'))].filter(Boolean).join('')
  return <DocumentLinks name={name} path={path} closed={book?.closed} disabled={book?.encrypted}
    links={links} open={target => context.jump(target, owner.notebook)} />
}

export function Findings({ context, file, observation }: {
  context: LookupContext; file: Asset; observation: Observation
}) {
  const { complete, time, notes, values, issues, excluded } = observation
  const count = displayCount(observation)
  const groups = new Map<string, typeof notes>()
  for (const note of notes) {
    const list = groups.get(note.rootID) ?? []
    list.push(note)
    groups.set(note.rootID, list)
  }
  return <>
    <div className="coverage">
      <span>{count === '—' ? t('noneConfirmed') : t('referenceCount', { count })} · {complete ? t('complete') : t('incomplete')}</span>
      <time>{date(time)}</time>
    </div>
    {!!issues.length && <details className="issues"><summary>{t('reasons', { count: issues.length })}</summary>
      {issues.map(reason => <p key={reason}>{reason}</p>)}</details>}
    {!!excluded.length && <p>{t('excluded', { names: excluded.join(t('separator')) })}</p>}
    {complete && !notes.length && !values.length && <p>
      {file.databases.length || file.documents.size
        ? t('hint')
        : t('none')}
    </p>}
    <ReferenceRows items={[...groups]}>{([id, matches]) => {
      const excerpts = new Map(file.documents.get(id)?.flatMap(hint =>
        'excerpt' in hint ? [[hint.block_id, excerptText(hint)] as const] : []))
      const links = matches.map(note => ({
        target: note.blockID || note.rootID, kind: note.type === 'title-image' ? '题头图' : '正文', excerpt: excerpts.get(note.blockID),
      }))
      return <Targets key={id} context={context} owner={matches[0]} links={links} />
    }}</ReferenceRows>
    <ReferenceRows items={values}>{value => {
      const db = context.databases.get(value.avID)
      const field = db?.values.find(cell => cell.id.endsWith('/' + value.valueID))?.field
      const detail = (field ? t('field', { field }) : t('cell')) + (values.length > 1 ? ' · ' + value.valueID.slice(-7) : '')
      return <Fragment key={value.avID + '/' + value.valueID}>
        <DatabaseRow name={db?.name || context.state.databaseNames?.get(value.avID) || value.avID}
          detail={detail} title={value.avID + '\n' + value.valueID} />
        {!value.owners.length && <p>{t('noEmbeds')}</p>}
        <ReferenceRows items={value.owners}>{owner => {
          const blocks = db?.embeddings.filter(x => x.root_id === owner.rootID && x.box === owner.notebook)
          const links = blocks?.length ? blocks.map(block => ({ target: block.block_id, kind: '嵌入位置' }))
            : [{ target: owner.rootID, kind: '嵌入文档' }]
          return <Targets key={owner.notebook + '/' + owner.rootID} context={context} owner={owner} links={links} />
        }}</ReferenceRows>
      </Fragment>
    }}</ReferenceRows>
    {values.some(value => value.owners.length) && <p>{t('embeddingNote')}</p>}
  </>
}
