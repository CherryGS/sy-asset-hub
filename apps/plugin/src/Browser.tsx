import { BatchDialog, type LibraryConversion } from './BatchDialog'
import { selectRange } from './listSelection'
import type { ResourceAction } from './avif/action'
import { imageExtension } from './avif/manual'
import { fileCount, filterLabel, t } from './browserMessages'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Copy, FileQuestionMark, Files, FileText, FileWarning, Folder, FolderInput, Folders, Link2, List, PanelRight, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import type { App } from 'siyuan'
import { filterRanges, groups, noFilters as noFileFilters, results, retainSelection, units, type Asset, type Filters as FileFilters, type Mode, type SortKey } from './assets'
import { useWorkspace } from './useWorkspace'
import { checkRequested, type Inbox, type Reveal } from './editor'
import { expandTarget, revealConditions } from './reveal'
import type { SizeQueue } from './sizes'
import { VirtualRows } from './VirtualRows'
import { MigrationDialog } from './MigrationDialog'
import { viewingSequence, type Row } from './rows'
import { FileViewer, type Sequence } from './FileViewer'
import { openFile, openLocation } from './navigation'
import { CheckMenu, CheckProgress, CheckSummary, DuplicateSummary } from './Lookup'
import { actionable, changeSelection, currentCopies, duplicateView, revealMode } from './duplicateView'
import { checking, checkDescription, documentIndex, displayCount, duplicateLabel, forBrowsing, knownCount, listChanged, mixedAssets, summaryLabel, systemFileNotice } from './observations'
import type { Notebook, UsageScope, UsageService } from './usage'
import { hasUsageFilters, matchesUsage, noUsageFilters, outdatedZero, sources, statuses, type UsageFilters } from './usageFilters'
import { Details, FileIcon, References } from './Details'
import { NightMenu } from './night/NightMenu'
import { Preview } from './Preview'
import { previewKind } from './previewContent'
import { bytes, date } from './format'
import { CopyField } from './CopyField'
import { orderedSelection, resourceLinks } from './resourceLinks'

const modes = [['flat', List], ['folder', Folders], ['document', FileText], ['duplicates', Files]] as const
const disabled = () => false
const noop = () => () => {}
type Filters = FileFilters & UsageFilters
const noFilters: Filters = { ...noFileFilters, ...noUsageFilters }
const columns: SortKey[] = ['label', 'ext', 'size', 'updated', 'references']
type FileOverlay = { kind: 'menu' | 'properties' | 'preview'; file: Asset; x: number; y: number }
type FolderOverlay = { kind: 'folder'; path: string; x: number; y: number }
type Popup = { kind: 'filters' | 'check' | 'summary' | 'duplicates' } | FileOverlay | FolderOverlay
type BeforeClick = { path: string; selection: Set<string>; inspect?: string; anchor?: string }

function toggle<T>(values: ReadonlySet<T>, key: T) {
  const next = new Set(values)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

const paneKey = 'sy-asset-hub:reference-pane'

function readPane() {
  try {
    const value = JSON.parse(localStorage.getItem(paneKey) || 'null')
    if (typeof value?.open === 'boolean' && Number.isFinite(value.width) && value.width >= 200) {
      return { open: value.open as boolean, width: value.width as number }
    }
  } catch { /* Storage may be unavailable in the host. */ }
  return { open: true, width: 262 }
}

export function Browser({ app, title, usage, inbox, convert, showMessage }: {
  convert?: LibraryConversion; app: App; title: string; usage: UsageService; inbox: Inbox
  showMessage: typeof import('siyuan').showMessage
}) {
  const enabled = useSyncExternalStore(convert?.subscribe ?? noop, convert?.enabled ?? disabled)
  const [batch, setBatch] = useState<string[]>()
  const { assets, hints, sizes, measured, complete, settled, message, indexMessage, loading, waiting, reload, databases, partial, indexedAt,
    reveal, setReveal } = useWorkspace(inbox, usage)
  const state = useSyncExternalStore(usage.subscribe, usage.getSnapshot)
  const revision = useRef(state.revision)
  useLayoutEffect(() => {
    if (state.revision !== revision.current) {
      revision.current = state.revision
      reload()
    }
  }, [state.revision, reload])
  useEffect(() => {
    const request = new AbortController()
    void usage.refreshNotebooks(request.signal)
    return () => request.abort()
  }, [usage, sizes])
  const [applied, apply] = useState(state)
  useLayoutEffect(() => sizes.availability(state.availability), [sizes, state.availability])
  const busy = checking(state)
  const summary = useMemo(() => !busy && state.scope ? summaryLabel(state) : '', [busy, state])
  const docs = useMemo(() => {
    const index = documentIndex(assets, databases)
    for (const hint of hints ?? []) if (hint.root_id && !index.has(hint.root_id)) index.set(hint.root_id, hint)
    for (const [id, doc] of state.discoveredDocs ?? []) {
      if (!index.has(id) && state.notebooks.get(doc.box)?.encrypted === false) index.set(id, doc)
    }
    return index
  }, [assets, databases, hints, state.discoveredDocs, state.notebooks])
  const byDatabase = useMemo(() => new Map(databases?.map(db => [db.id, db])), [databases])
  const byPath = useMemo(() => mixedAssets(assets, state.availability, true),
    [assets, state.availability])
  const choices = useMemo(() => [...mixedAssets(assets, state.availability).values()], [assets, state.availability])
  const pending = useMemo(() => new Set(busy ? state.paths : []), [busy, state.paths])
  if (state.status === 'idle' && applied !== state) apply(state)
  else if (applied.availability && applied.availability !== state.availability) {
    // An arrival should not apply unrelated pending filters or regrouping.
    const recovered = [...applied.availability.keys()].filter(path => !state.availability?.has(path))
    if (recovered.length) {
      const availability = new Map(applied.availability)
      for (const path of recovered) availability.delete(path)
      apply({ ...applied, availability })
    }
  }
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(noFilters)
  const filterCount = filters.types.size + filters.sources.size + [
    filters.notebook, filters.status, filters.availability,
    filters.minimum || filters.maximum || filters.unknownSize, filters.from || filters.through || filters.unknownDate, filters.folder,
  ].filter(Boolean).length
  const { sizeError, dateError } = filterRanges(filters)
  const [mode, setMode] = useState<Mode>('flat')
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const [sort, setSort] = useState<SortKey>('updated')
  const [asc, setAsc] = useState(false)
  const anchor = useRef<string | undefined>(undefined)
  const [selection, setSelection] = useState(new Set<string>())
  const [inspect, setInspect] = useState<string>()
  const sizeFilter = filters.unknownSize || !!(!sizeError && (filters.minimum || filters.maximum))
  const pendingSizes = !complete && (sort === 'size' || sizeFilter)
  const scan = pendingSizes || (!loading && assets.length <= 256)
  useLayoutEffect(() => sizes.demand(selection, scan), [sizes, selection, scan])
  const [pane, setPane] = useState(readPane)
  const [narrow, setNarrow] = useState(false)
  const [overlay, setOverlay] = useState(false)
  const [overlayWidth, setOverlayWidth] = useState<number>()
  const showPane = narrow ? overlay : pane.open
  const togglePane = (open: boolean) => narrow ? setOverlay(open) : setPane({ ...pane, open })
  const resize = (width: number) => narrow ? setOverlayWidth(width) : setPane({ ...pane, width })
  useEffect(() => {
    function save() {
      try {
        localStorage.setItem(paneKey, JSON.stringify(pane))
      } catch { /* Retain the in-tab preference if persistence is unavailable. */ }
    }
    const timer = window.setTimeout(save, 150)
    window.addEventListener('pagehide', save)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [pane])
  const [popup, setPopup] = useState<Popup>()
  const [viewer, setViewer] = useState<Sequence>()
  const [focusPath, setFocusPath] = useState<string>()
  const beforeClick = useRef<BeforeClick | undefined>(undefined)
  const migrating = !!state.migration
  if (viewer && (migrating || reveal)) setViewer(undefined)
  useLayoutEffect(() => {
    if (migrating) dismiss()
  }, [migrating])
  const root = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const timer = useRef<number>(0)
  const opening = useRef<AbortController | null>(null)
  const project = useMemo(() => (data: typeof applied) => {
    const rows = mixedAssets(assets, data.availability)
    const candidates = [...rows.values()].filter(file =>
      !hasUsageFilters(filters) || matchesUsage(file, data.latest.get(file.path), indexedAt, filters))
    // Until all sizes settle, keep browsing with the other conditions. Treating
    // pending reads as unknown would hide matches and discard selections.
    const active = pendingSizes && !settled ? { ...filters, minimum: '', maximum: '', unknownSize: false } : filters
    return results(forBrowsing(candidates, data.latest, docs), search, active, sort, asc, file => {
      const checked = data.latest.get(file.path)
      return outdatedZero(rows.get(file.path)!, checked, indexedAt) ? undefined : knownCount(checked)
    })
  }, [assets, docs, indexedAt, search, filters, sort, asc, pendingSizes, settled])
  const files = useMemo(() => project(applied), [project, applied])
  const copies = useMemo(() => currentCopies(state.duplicates, byPath, measured ? sizes.merge : undefined),
    [state.duplicates, byPath, sizes, measured])
  const view = useMemo(() => mode === 'duplicates' ? duplicateView(files, copies.members) : undefined, [mode, files, copies])
  const grouped = useMemo(() => mode === 'duplicates' ? view!.groups : groups(files, mode, search), [files, mode, search, view])
  const active = useMemo(() => actionable(selection, view?.paths), [selection, view])
  const inspected = inspect && view?.context.has(inspect) ? byPath.get(inspect) : undefined
  if (inspect && !inspected) setInspect(undefined)
  const selected = useMemo(() => orderedSelection(grouped, active).map(file => ({
    ...byPath.get(file.path)!, detail: file.detail,
  })), [byPath, grouped, active])
  const currentFile = useMemo(() => {
    const current = [...active].at(-1)
    return inspected ?? selected.find(file => file.path === current)
  }, [active, selected, inspected])
  const unsettled = waiting || pendingSizes || !!sizeError || !!dateError
  const allSelected = files.length > 0 && selected.length === files.length
  const selectLabel = t(allSelected ? 'clearResults' : 'selectResults')
  useLayoutEffect(() => { anchor.current = undefined }, [mode, search, filters, sort, asc])
  function selectAll(clear: boolean) {
    if (unsettled) return
    anchor.current = undefined
    setSelection(clear ? new Set() : new Set(files.map(file => file.path)))
  }
  function select(path: string, multiple: boolean, shift = false, checkbox = false) {
    if (mode === 'flat' && shift && !unsettled) {
      const range = selectRange(files, anchor.current, path, multiple ? active : undefined)
      if (range) {
        setSelection(range)
        return
      }
    }
    anchor.current = path
    const next = changeSelection(active, path, multiple || checkbox, view?.context)
    setInspect(next.inspect)
    setSelection(next.selection)
  }
  function start(scope: UsageScope, target = currentFile) {
    dismiss()
    if (busy || state.converting) return
    const targets = scope === 'selected' ? selected : scope === 'current' && target ? [target] : []
    if (scope === 'current' && target && !active.has(target.path)) select(target.path, false)
    void usage.start(scope, targets.map(file => file.path), partial, scope === 'selected' || scope === 'current' ? [...byPath.keys()] : undefined)
  }
  function jump(id: string, box: string) {
    opening.current?.abort()
    const request = new AbortController()
    opening.current = request
    void openLocation(app, id, box, request.signal)
  }
  const changed = useMemo(() => {
    if (applied.latest === state.latest && applied.availability === state.availability) return false
    const latest = project(state)
    if (mode !== 'duplicates') return listChanged(grouped, groups(latest, mode, search))
    const next = duplicateView(latest, copies.members)
    return listChanged(grouped, next.groups) || next.paths.size !== view!.paths.size || [...next.paths].some(path => !view!.paths.has(path))
  }, [applied, state, project, grouped, mode, search, copies, view])
  const counted = useMemo(() => (selected.length ? selected : files).filter(file =>
    (!view || view.paths.has(file.path)) && !byPath.get(file.path)?.unavailable), [selected, files, byPath, view])
  const total = useMemo(() => {
    if (!counted.length || loading || pendingSizes || measured < counted.length) return ''
    let sum = 0
    for (const file of counted) {
      const size = sizes.get(file.path)?.size
      if (size == null) return ''
      sum += size
    }
    return bytes(sum)
  }, [counted, sizes, measured, loading, pendingSizes])

  if (!waiting && !(settled && pendingSizes) && selection.size !== selected.length) {
    const retained = retainSelection(files, selection)
    if (retained.size !== selection.size) setSelection(retained)
  }
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 525))
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [])
  const resetScroll = useEffectEvent(() => {
    if (!reveal) list.current?.scrollTo(0, 0)
  })
  useLayoutEffect(() => resetScroll(), [search, filters, sort, asc, mode, sizes])
  useLayoutEffect(() => () => opening.current?.abort(), [sizes])

  function dismiss() {
    window.clearTimeout(timer.current)
    setPopup(undefined)
  }
  useEffect(() => {
    const doc = root.current!.ownerDocument
    function outside(event: PointerEvent) {
      if (!event.composedPath().some(el => el instanceof Element && el.matches('.popup,.filter-toggle,.query-toggle'))) dismiss()
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') dismiss()
    }
    function hidePreview() {
      window.clearTimeout(timer.current)
      setPopup(current => current?.kind === 'preview' ? undefined : current)
    }
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('visibilitychange', hidePreview)
    doc.addEventListener('keydown', escape, true)
    return () => {
      window.clearTimeout(timer.current)
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('visibilitychange', hidePreview)
      doc.removeEventListener('keydown', escape, true)
    }
  }, [])

  function details(file: Asset) {
    setPopup({ kind: 'properties', file, x: 0, y: 0 })
  }
  const [shown, setShown] = useState<Reveal>()
  const target = reveal && !reveal.signal.aborted && byPath.get(reveal.file.path)
  const needSize = target && !target.unavailable && sizeFilter && !sizes.get(target.path) ? target : undefined
  useLayoutEffect(() => {
    if (needSize) void sizes.resolve(needSize)
  }, [needSize, sizes])
  if (reveal && target && shown === reveal) {
    const expanded = expandTarget(grouped, mode, target.path, collapsed)
    if (collapsed !== expanded) setCollapsed(expanded)
  } else if (reveal && target && !target.unavailable && !needSize && !(waiting && (search || hasUsageFilters(filters)))) {
    const file = sizes.merge(target)
    const [browsing] = forBrowsing([file], applied.latest, docs)
    const conditions = revealConditions(file, browsing, filters, search, applied.latest.get(file.path), indexedAt)
    setFilters(conditions.filters)
    setSearch(conditions.search)
    setMode(revealMode(mode, file.path, copies.members))
    setInspect(undefined)
    setSelection(new Set([file.path]))
    setPopup(reveal.action === 'properties' ? { kind: 'properties', file, x: 0, y: 0 } : undefined)
    if (reveal.action === 'check') {
      setOverlay(true)
      if (!narrow) setPane({ ...pane, open: true })
    }
    setShown(reveal)
  }
  const onShown = useEffectEvent((request: Reveal) => {
    window.clearTimeout(timer.current)
    opening.current?.abort()
    checkRequested(request, usage, byPath.keys(), partial, showMessage)
  })
  useLayoutEffect(() => {
    if (shown) {
      anchor.current = shown.file.path
      onShown(shown)
    }
  }, [shown])

  function stopReveal() {
    if (reveal) setReveal(undefined)
  }
  async function copyLinks(targets: Asset[], inlineImages: boolean, clipboard?: DataTransfer) {
    if (!targets.length) return
    dismiss()
    try {
      const text = resourceLinks(targets, byPath, inlineImages)
      if (!text) {
        showMessage(t('ambiguousCopy'), 3000, 'error')
        return
      }
      if (clipboard) clipboard.setData('text/plain', text)
      else await navigator.clipboard.writeText(text)
      showMessage(inlineImages ? t('copiedReferences', { n: targets.length }) : t('copiedMarkdown'), 1500)
    } catch {
      showMessage(t('clipboardError'), 3000, 'error')
    }
  }
  function closeViewer(path: string) {
    setViewer(undefined)
    setCollapsed(expandTarget(grouped, mode, path, collapsed))
    setFocusPath(path)
  }
  async function activate(file: Asset, doubleClick = false) {
    opening.current?.abort()
    const prior = doubleClick ? beforeClick.current : undefined
    beforeClick.current = undefined
    if (doubleClick) dismiss()
    if (file.unavailable) return details(file)
    const request = new AbortController()
    opening.current = request
    try {
      const info = file.local == null || (doubleClick && file.size == null) ? await sizes.resolve(file) : file
      if (request.signal.aborted || usage.getSnapshot().availability?.has(file.path)) return
      if (doubleClick && previewKind(info)) {
        const previous = prior?.path === file.path ? prior : undefined
        const scope = previous ? orderedSelection(grouped, actionable(previous.selection, view?.paths)) : selected
        const sequence = viewingSequence(file.path, scope, grouped, collapsed)
        if (sequence) {
          if (previous) {
            setSelection(previous.selection)
            setInspect(previous.inspect)
            anchor.current = previous.anchor
          }
          setViewer({ ...sequence, fallback: true })
          return
        }
      }
      const tab = openFile(app, info)
      if (!tab) details(info)
      else await tab
    } catch {
      if (!request.signal.aborted) details(file)
    }
  }
  function preview(file: Asset, event: MouseEvent) {
    if (viewer || file.unavailable || (popup && popup.kind !== 'preview')) return
    const icon = event.currentTarget.getBoundingClientRect()
    const rect = root.current!.getBoundingClientRect()
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setPopup({ kind: 'preview', file, x: icon.right - rect.left + 4, y: icon.top - rect.top })
    }, 360)
  }
  function leave() {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setPopup(current => current?.kind === 'preview' ? undefined : current), 220)
  }

  function contextMenu(event: MouseEvent, target: { kind: 'folder'; path: string } | { kind: 'menu'; file: Asset }) {
    event.preventDefault()
    event.stopPropagation()
    window.clearTimeout(timer.current)
    const rect = root.current!.getBoundingClientRect()
    const row = event.currentTarget.getBoundingClientRect()
    const keyboard = !event.clientX && !event.clientY
    setPopup({ ...target, x: (keyboard ? row.left + 24 : event.clientX) - rect.left,
      y: (keyboard ? row.bottom : event.clientY) - rect.top })
  }

  function usageCell(path: string, notice?: string) {
    const checked = state.latest.get(path)
    const changed = outdatedZero(byPath.get(path)!, checked, indexedAt)
    const title = checkDescription(checked) + (changed ? '\n' + t('newHintNotice') : '')
    return <div title={notice ? title + '\n' + notice : title} className="usage-count">
      {pending.has(path) && '… '}
      {changed ? <small>{t('newHints')}</small> : <>{checked?.historical && <small>{t('history')} </small>}{displayCount(checked)}</>}
    </div>
  }

  function renderRow({ group, depth, file: asset }: Row, index: number) {
    const GroupIcon = view ? Copy : mode === 'folder' ? Folder : FileText
    const closed = collapsed.has(group.key)
    const documentGroup = mode === 'document'
    const heading = documentGroup && group.key === 'unknown' ? t('noDocuments') : group.title
    const split = documentGroup ? heading.lastIndexOf('/') : -1
    const count = group.count ?? group.files.length
    if (!asset) return <button className="group-heading" data-row={index} aria-expanded={!closed} title={mode === 'folder' ? group.key : heading}
          onContextMenu={mode !== 'folder' ? undefined : event => contextMenu(event, { kind: 'folder', path: group.key })}
          style={{ paddingLeft: 10 + Math.min(depth * 16, 80) }} onClick={() => setCollapsed(toggle(collapsed, group.key))}>
          <ChevronRight /><GroupIcon /><span>{heading.slice(split + 1) || heading}</span>
          {split > 0 && <small className="doc-parent">{heading.slice(0, split)}</small>}
          <small className="group-count">{view ? t('copies', { n: count }) : documentGroup ? fileCount(count) : count}</small>
        </button>
    const live = byPath.get(asset.path)!
    const file = sizes.merge({ ...live, detail: asset.detail })
    const notice = systemFileNotice(file)
    const context = view?.context.has(file.path)
    return <div className="grid-row asset" data-row={index} role="option" data-context={context}
        aria-selected={active.has(file.path)} aria-current={inspected?.path === file.path} tabIndex={0}
        onClick={event => {
          event.currentTarget.focus()
          // Both clicks precede dblclick. Keep a single click immediate without losing the viewer scope.
          if (event.detail === 1) {
            beforeClick.current = active.size > 1 ? { path: file.path, selection, inspect, anchor: anchor.current } : undefined
          }
          select(file.path, event.ctrlKey || event.metaKey, event.shiftKey)
        }}
        onDoubleClick={() => void activate(file, true)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            if (event.key === ' ') select(file.path, event.ctrlKey || event.metaKey, event.shiftKey, true)
            else if (event.altKey) details(file)
            else void activate(file)
          }
        }}
        onContextMenu={event => contextMenu(event, { kind: 'menu', file })}>
        <div className="filename" style={{ paddingLeft: documentGroup ? 48 : 10 + Math.min(80, depth * 16 + (group.key ? 20 : 0)) }}>
          {mode === 'flat' && <input className="file-check" type="checkbox" checked={active.has(file.path)}
            aria-label={t('selectFile', { name: file.label })} tabIndex={-1} readOnly
            onDoubleClick={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              event.currentTarget.closest<HTMLElement>('.asset')?.focus({ preventScroll: true })
              select(file.path, event.ctrlKey || event.metaKey, event.shiftKey, true)
            }} />}
          <span className="file-icon" onMouseEnter={event => preview(file, event)} onMouseLeave={leave}
            title={file.unavailable && (file.observed ? filterLabel(file.unavailable) + ' · ' + date(file.observed) : t('refilter'))}>
            {file.unavailable === '缺失' ? <FileWarning className="missing-icon" role="img" aria-label={filterLabel('缺失')} />
              : file.unavailable ? <FileQuestionMark role="img" aria-label={t('unknownFile')} /> : <FileIcon file={file} />}
          </span>
          <span title={file.path}>{file.label}</span>{file.detail && <small title={file.detail}>{file.detail}</small>}
          {notice && <small title={notice}>{t('systemFile')}</small>}
          {context && <small className="context-label">{t('compareOnly')}</small>}
        </div>
        <div>{file.ext || '—'}</div><div>{file.unavailable ? '—' : sizes.get(file.path) ? bytes(file.size) : '…'}</div><div>{date(file.updated)}</div>
        {usageCell(file.path, notice)}
      </div>
  }

  const activeFile = popup && 'file' in popup && byPath.get(popup.file.path)
  const report = state.duplicates
  const comparing = busy && state.scope === 'duplicates'
  const references = inspected ? [inspected] : selected
  const modal = !!state.migration || !!batch || !!viewer
  const multiple = mode === 'flat' && selected.length > 1
  const showBatch = multiple && enabled && selected.some(file => imageExtension.test(file.path))
  const canBatch = showBatch && !unsettled && !busy && !state.converting && !modal
  function openBatch() {
    if (!canBatch || !convert?.enabled()) return
    dismiss()
    setBatch(selected.map(file => file.path))
  }
  function menuAction(file: Asset) {
    if (popup?.kind !== 'menu' || busy || state.converting) return
    if (multiple && active.has(file.path)) return canBatch ? { label: t('batchAvif'), click: openBatch } : undefined
    if (!file.unavailable && sizes.merge(file).local !== false) return convert?.resource(file.path)
  }
  return <main ref={root} aria-label={title} onPointerDownCapture={stopReveal} onWheelCapture={stopReveal} onKeyDownCapture={stopReveal}>
    <nav inert={modal}>
      {modes.map(([value, Icon]) => <button key={value} title={t(value)} aria-label={t(value)}
        aria-pressed={mode === value} onClick={() => setMode(value)}><Icon /><span>{t(value)}</span></button>)}
      <div className="search"><Search /><input type="text" aria-label={t('search')} placeholder={t('search')} value={search}
        onChange={event => { apply(state); setSearch(event.target.value) }} />
        {search && <button aria-label={t('clearSearch')} title={t('clearSearch')} onClick={() => { apply(state); setSearch('') }}><X /></button>}
      </div>
      <button className="filter-toggle" title={t('filter')} aria-label={t('filter')} aria-pressed={!!filterCount || popup?.kind === 'filters'}
        onClick={() => setPopup(popup?.kind === 'filters' ? undefined : { kind: 'filters' })}>
        <SlidersHorizontal />{filterCount || null}</button>
      <button title={t('refreshHint')} aria-label={t('refresh')} onClick={() => { apply(state); reload() }}><RefreshCw /></button>
      <button className="query-toggle" disabled={state.converting} title={t('checkHint')} aria-label={t('check')} aria-expanded={popup?.kind === 'check'}
        onClick={() => setPopup(popup?.kind === 'check' ? undefined : { kind: 'check' })}><Link2 /><span>{t('check')}</span></button>
      <button title={t('hints')} aria-label={t('hints')} aria-pressed={showPane} onClick={() => togglePane(!showPane)}><PanelRight /></button>
    </nav>
    <div className="body" inert={modal}>
      <div className="table" onKeyDown={event => {
        if (mode !== 'flat' || !(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'a') return
        if (!(event.target as Element).closest('.rows,.file-check')) return
        event.preventDefault()
        event.stopPropagation()
        selectAll(false)
      }}>
        <div className="grid-row headings">
          {columns.map(key => {
            const heading = <button key={key} title={key === 'references' ? t('countHelp') : undefined}
              onClick={() => {
                apply(state)
                setAsc(key === sort ? !asc : key === 'label' || key === 'ext')
                setSort(key)
              }}>{t(key)}{key === sort && (asc ? <ArrowUp /> : <ArrowDown />)}</button>
            if (mode !== 'flat' || key !== 'label') return heading
            return <div className="select-results" key={key}>
              <input className="file-check" type="checkbox" title={selectLabel} aria-label={selectLabel}
                checked={allSelected} disabled={!files.length || unsettled} onChange={() => selectAll(allSelected)}
                ref={node => { if (node) node.indeterminate = selected.length > 0 && !allSelected }} />
              {heading}
            </div>
          })}
        </div>
        {/* A fresh inventory also drops thumbnails, even for replacements with identical metadata. */}
        <VirtualRows key={indexedAt} list={list} groups={grouped} mode={mode} collapsed={collapsed} renderRow={renderRow} onWindow={sizes.window}
          focusPath={focusPath} onFocused={() => setFocusPath(undefined)}
          reveal={shown === reveal ? reveal : undefined} onRevealed={waiting || pendingSizes ? undefined : stopReveal}
          onCopy={event => {
            if (!selected.length) return
            event.preventDefault()
            event.stopPropagation()
            void copyLinks(selected, true, event.clipboardData)
          }}
          onScroll={() => { if (!popup || popup.kind === 'preview' || popup.kind === 'folder' || popup.kind === 'menu') dismiss() }}>
          {view ? !grouped.length && <p>{comparing ? t('checkingDuplicates')
            : !report ? t('startDuplicates')
            : message || (copies.members.size ? t('noMatchingDuplicates')
              : copies.stale ? t('noGroups')
              : report.canceled || report.gaps.length ? t('unconfirmedDuplicates') : t('noDuplicates'))}</p>
            : !files.length && <p>{message || (pendingSizes ? t('readingSizes') : assets.length ? t('noMatches') : t('empty'))}</p>}
        </VirtualRows>
      </div>
      {showPane && <References files={references} context={{ state, docs, databases: byDatabase, jump }}
        query={() => start(references.length === 1 ? 'current' : 'selected', references[0])}
        status={indexMessage} width={narrow ? overlayWidth ?? pane.width : pane.width}
        resize={resize} close={() => togglePane(false)} />}
    </div>
    <footer inert={modal}><span>{(loading || pendingSizes) && t('provisional') + ' '}{view
      ? t('duplicateTotal', { matches: view.paths.size, shown: view.paths.size + view.context.size })
      : fileCount(files.length)}{selected.length > 0 && ' · ' + t('selected', { n: selected.length })}{total && ' · ' + total}</span>
      {showBatch && <button className="batch-open" disabled={!canBatch} onClick={openBatch}>{t('batchAvif')}</button>}
      {scan && !complete && !!assets.length && <span role="status">{t('sizeProgress', { done: measured, total: assets.length })}
        {pendingSizes && ' · ' + t(sizeFilter ? 'applyFilter' : 'applySort')}</span>}
      {(sizeError || dateError) && <span role="alert">{t('invalidRange', { error: sizeError || dateError })}</span>}
      {message && <span>{message}</span>}
      {view && !loading && copies.stale && <span>{t('stale')}</span>}
      {view && report && (busy || state.scope !== 'duplicates') &&
        <button className="query-toggle reapply" onClick={() => setPopup({ kind: 'duplicates' })}>
          {comparing && t('previous') + ' · '}{duplicateLabel(report)}
        </button>}
      {changed && <button className="reapply" onClick={() => apply(state)}>{t('applyLatest')}</button>}
      {busy ? <CheckProgress state={state} cancel={usage.cancel} />
        : state.scope ? <button className="query-toggle result-summary" title={t('checkDetails')}
          onClick={() => setPopup(popup?.kind === 'summary' || popup?.kind === 'duplicates'
            ? undefined : { kind: state.scope === 'duplicates' ? 'duplicates' : 'summary' })}>{summary}</button>
          : <span>{indexMessage || (state.memoryOnly ? t('memoryOnly') : state.latest.size ? t('loaded') : t('partialHints'))}</span>}
    </footer>
    {batch && convert && <BatchDialog paths={batch} start={convert.batch} close={() => setBatch(undefined)} />}
    {viewer && <FileViewer sequence={viewer} inventory={byPath} sizes={sizes} open={activate} close={closeViewer} />}
    {state.migration && <MigrationDialog state={state.migration} usage={usage} />}
    {!state.converting && popup?.kind === 'check' && <CheckMenu state={state} current={currentFile} size={selected.length} total={choices.length}
      partial={partial} start={start} cancel={usage.cancel} />}
    {popup?.kind === 'summary' && <CheckSummary state={state} close={dismiss} />}
    {popup?.kind === 'duplicates' && report && <DuplicateSummary report={report} close={dismiss}
      show={() => { dismiss(); setMode('duplicates') }} />}
    {popup?.kind === 'filters' && <FilterPanel assets={choices} filters={filters} notebooks={state.notebooks}
      change={value => { apply(state); setFilters(value) }} />}
    {popup?.kind === 'folder' && <FolderMenu key={popup.path} popup={popup} />}
    {popup && 'file' in popup && activeFile && !(popup.kind === 'preview' && activeFile.unavailable) &&
      <FilePopup key={popup.kind + ':' + activeFile.path + ':' + activeFile.unavailable} popup={{ ...popup, file: activeFile }} sizes={sizes} close={dismiss} details={details} leave={leave}
      open={activate} copy={copyLinks} selection={active.has(popup.file.path) ? selected : [activeFile]}
      view={() => {
        opening.current?.abort()
        dismiss()
        setViewer(viewingSequence(activeFile.path, selected, grouped, collapsed))
      }}
      conversion={menuAction(activeFile)}
      migrate={busy || state.converting || activeFile.unavailable || sizes.merge(activeFile).local === false ? undefined : () => {
        dismiss()
        void usage.previewMigration({ path: activeFile.path })
      }}
      query={busy || state.converting ? undefined : () => start('current', activeFile)}
      enter={() => window.clearTimeout(timer.current)} />}
  </main>
}

function FilterPanel({ assets, filters, notebooks, change }: {
  assets: Asset[]; filters: Filters; notebooks: ReadonlyMap<string, Notebook>; change: (value: Filters) => void
}) {
  const books = [...notebooks.values()].filter(book => !book.encrypted)
  const negative = filters.status === '无引用' || filters.status === '未确定'
  const types = useMemo(() => [...new Set(assets.map(file => file.category))], [assets])
  const extensions = useMemo(() => [...new Set(assets.map(file => '.' + file.ext))].sort(), [assets])
  const { sizeError, dateError } = filterRanges(filters)
  const missingSize = useMemo(() => assets.some(file => file.size == null), [assets])
  const missingDate = useMemo(() => assets.some(file => file.updated == null), [assets])
  function choice(value: string, label: string) {
    return <button key={value} aria-pressed={filters.types.has(value)}
      onClick={() => change({ ...filters, types: toggle(filters.types, value) })}>
      {label}
    </button>
  }
  function field(key: 'minimum' | 'maximum' | 'from' | 'through', label: string) {
    const size = key === 'minimum' || key === 'maximum'
    return <input type={size ? 'number' : 'date'} min={size ? 0 : undefined} step={size ? 'any' : undefined}
      aria-label={label} aria-invalid={!!(size ? sizeError : dateError)} placeholder={label} value={filters[key]}
      onChange={e => change({ ...filters, [key]: e.target.value, [size ? 'unknownSize' : 'unknownDate']: false })} />
  }
  return <div className="popup filters">
    <header>{t('filter')}<button onClick={() => change(noFilters)}>{t('reset')}</button></header>
    <div className="choices">
      <small>{t('availability')}</small>
      {(['全部', '存在', '缺失', '未确定'] as const).map(value => {
        const availability = value === '全部' ? undefined : value
        return <button key={value} aria-pressed={filters.availability === availability}
          onClick={() => change({ ...filters, availability })}>{filterLabel(value)}</button>
      })}
    </div>
    <small>{t('type')}</small>
    <div className="choices">{types.map(type => choice(type, filterLabel(type)))}</div>
    <small>{t('extension')}</small>
    <div className="choices">{extensions.map(ext => choice(ext, ext.slice(1) || t('noExtension')))}</div>
    <div className="filter-label">
      <small>{t('fileSize')}</small>
      {(missingSize || filters.unknownSize) && <button aria-pressed={filters.unknownSize}
        onClick={() => change({ ...filters, minimum: '', maximum: '', unknownSize: !filters.unknownSize })}>{t('unknownSize')}</button>}
    </div>
    <div className="range size-range">
      {field('minimum', t('min'))}<small>{t('to')}</small>{field('maximum', t('max'))}
      <select aria-label={t('unit')} value={filters.unit} onChange={e => change({ ...filters, unit: e.target.value as Filters['unit'] })}>
        {Object.keys(units).map(unit => <option key={unit}>{unit}</option>)}
      </select>
    </div>
    {sizeError && <small role="alert">{sizeError}</small>}
    <div className="filter-label">
      <small>{t('date')}</small>
      {(missingDate || filters.unknownDate) && <button aria-pressed={filters.unknownDate}
        onClick={() => change({ ...filters, from: '', through: '', unknownDate: !filters.unknownDate })}>{t('unknownDate')}</button>}
    </div>
    <div className="range">
      {field('from', t('from'))}<small>{t('to')}</small>{field('through', t('through'))}
    </div>
    {dateError && <small role="alert">{dateError}</small>}
    <div className="filter-label">
      <small>{t('directory')}</small>
      <label><input type="checkbox" checked={filters.recursive}
        onChange={e => change({ ...filters, recursive: e.target.checked })} />{t('recursive')}</label>
    </div>
    <input className="folder-filter" type="text" aria-label={t('directory')} spellCheck={false}
      placeholder={t('folderHint')} value={filters.folder}
      onChange={e => change({ ...filters, folder: e.target.value })} />
    <div className="usage-filters">
      <div className="choices">
        <small>{t('status')}</small>
        {statuses.map(status => <button key={status} aria-pressed={filters.status === status}
          onClick={() => change({ ...filters, ...(status === '有引用' ? {} : noUsageFilters),
            status: filters.status === status ? '' : status })}>{filterLabel(status)}</button>)}
      </div>
      <div className="choices">
        <small>{t('source')}</small>
        {sources.map(source => <button key={source} aria-pressed={filters.sources.has(source)}
          title={source === '题头图' ? t('coverHint') : undefined}
          onClick={() => change({ ...filters, status: negative ? '' : filters.status,
            sources: toggle(filters.sources, source) })}>{filterLabel(source)}</button>)}
      </div>
      <label><small>{t('notebook')}</small>
        <select aria-label={t('refNotebook')} title={t('embedHint')} value={filters.notebook}
          onChange={e => change({ ...filters, status: negative ? '' : filters.status, notebook: e.target.value })}>
          <option value="">{t('allBooks')}</option>
          {filters.notebook && !books.some(book => book.id === filters.notebook) &&
            <option value={filters.notebook}>{t('unavailableBook')}</option>}
          {books.map(book => <option key={book.id} value={book.id}>
            {book.closed ? t('closedBook', { name: book.name }) : book.name}
          </option>)}
        </select>
      </label>
      <p>{filters.sources.has('题头图') ? t('coverHelp')
        : t('filterHelp')}</p>
    </div>
  </div>
}
function FolderMenu({ popup }: { popup: FolderOverlay }) {
  const { panel } = usePopupPosition(popup)
  return <div ref={panel} className="popup menu">
    <CopyField label={t('folderPath')} value={popup.path} caption={t('copyFolder')} />
  </div>
}

function FilePopup({ popup, sizes, close, details, enter, leave, query, migrate, conversion, copy, selection, open, view }: {
  conversion?: ReturnType<ResourceAction>
  sizes: SizeQueue
  popup: FileOverlay; close: () => void; details: (file: Asset) => void; query?: () => void; migrate?: () => void
  copy: (targets: Asset[], inlineImages: boolean) => void; selection: Asset[]
  open: (file: Asset) => void
  view: () => void
  enter: () => void; leave: () => void
}) {
  const { kind, file } = popup
  const [info, setInfo] = useState(file)
  const { panel, position } = usePopupPosition(popup)
  const drag = useRef<AbortController | null>(null)
  useEffect(() => () => drag.current?.abort(), [])

  function startDrag(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest('button')) return
    event.preventDefault()
    event.stopPropagation()
    const dialog = panel.current!
    const doc = dialog.ownerDocument
    const dx = event.clientX - dialog.offsetLeft
    const dy = event.clientY - dialog.offsetTop
    const { pointerId } = event
    drag.current?.abort()
    const gesture = new AbortController()
    drag.current = gesture
    const options = { capture: true, signal: gesture.signal }
    function track(e: PointerEvent) {
      if (e.pointerId !== pointerId) return
      if (e.type !== 'pointercancel' && (e.buttons & 1 || e.type === 'pointerup')) {
        position.current = placePopup(dialog, e.clientX - dx, e.clientY - dy)
      }
      if (e.type !== 'pointermove' || !(e.buttons & 1)) gesture.abort()
    }
    // Follow fast moves even if the host takes pointer capture from the header.
    event.currentTarget.setPointerCapture(pointerId)
    doc.addEventListener('pointermove', track, options)
    doc.addEventListener('pointerup', track, options)
    doc.addEventListener('pointercancel', track, options)
    doc.defaultView?.addEventListener('blur', () => gesture.abort(), { signal: gesture.signal })
  }
  useEffect(() => {
    if (file.unavailable || file.size != null || kind === 'menu') return
    let active = true
    void sizes.resolve(file).then(data => { if (active) setInfo(data) })
    return () => { active = false }
  }, [file, kind, sizes])
  return <div ref={panel} className={'popup ' + kind} onMouseEnter={enter} onMouseLeave={leave}
    role={kind === 'properties' ? 'dialog' : undefined} aria-label={kind === 'properties' ? t('properties') : undefined}>
    {kind === 'menu' && <>
      <button disabled={!!file.unavailable} onClick={view}>{t('viewer')}</button>
      <button disabled={selection.some(item => !!item.unavailable)} onClick={() => copy(selection, true)}>
        {t(selection.length > 1 ? 'copyReferences' : 'copyReference')}<small>{selection.length > 1 ? t('items', { n: selection.length }) : 'Ctrl+C'}</small></button>
      <button disabled={!query} onClick={query}>{t('checkFile')}<Link2 /></button>
      {selection.length === 1 && <NightMenu file={sizes.merge(file)} close={close} />}
      {conversion && <button onClick={() => { close(); conversion.click() }}>{conversion.label}</button>}
      <button disabled={!migrate} onClick={migrate}>{t('migrate')}<FolderInput /></button>
      <CopyField label={t('fileName')} value={file.name} caption={t('copyName')} />
      <CopyField label={t('assetPath')} value={file.path} caption={t('copyPath')} />
      <button disabled={!!file.unavailable || selection.some(item => !!item.unavailable)} onClick={() => copy([file], false)}>{t('copyMarkdown')}</button>
      <button onClick={() => details(file)}>{t('properties')}<small>Alt+Enter</small></button>
    </>}
    {kind === 'properties' && <>
      <header onPointerDown={startDrag}>
        {t('properties')}<button aria-label={t('closeProperties')} onClick={close}><X /></button>
      </header>
      <div className="property-body"><Details file={info} /></div>
    </>}
    {kind === 'preview' && <Preview file={info} view={view} open={() => { close(); open(info) }} />}
  </div>
}

function usePopupPosition({ kind, x, y }: FileOverlay | FolderOverlay) {
  const panel = useRef<HTMLDivElement>(null)
  const position = useRef<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const dialog = panel.current!
    const bounds = dialog.parentElement!
    function place() {
      const centered = kind === 'properties'
      const left = centered ? position.current?.left ?? (bounds.clientWidth - dialog.offsetWidth) / 2 : x
      const top = centered ? position.current?.top ?? (bounds.clientHeight - dialog.offsetHeight) / 2 : y
      placePopup(dialog, left, top)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(dialog)
    observer.observe(bounds)
    return () => observer.disconnect()
  }, [kind, x, y])
  return { panel, position }
}

function placePopup(dialog: HTMLElement, x: number, y: number) {
  const bounds = dialog.parentElement!
  const left = Math.max(6, Math.min(x, bounds.clientWidth - dialog.offsetWidth - 6))
  const top = Math.max(6, Math.min(y, bounds.clientHeight - dialog.offsetHeight - 6))
  dialog.style.left = left + 'px'
  dialog.style.top = top + 'px'
  return { left, top }
}
