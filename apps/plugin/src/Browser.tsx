import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Copy, FileQuestionMark, Files, FileText, FileWarning, Folder, FolderInput, Folders, Link2, List, PanelRight, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import { showMessage, type App } from 'siyuan'
import { filterRanges, groups, noFilters as noFileFilters, results, retainSelection, units, type Asset, type Filters as FileFilters, type Mode, type SortKey } from './assets'
import { useWorkspace } from './useWorkspace'
import { checkRequested, type Inbox, type Reveal } from './editor'
import { expandTarget, revealConditions } from './reveal'
import type { SizeQueue } from './sizes'
import { VirtualRows } from './VirtualRows'
import { MigrationDialog } from './MigrationDialog'
import type { Row } from './rows'
import { openFile, openLocation } from './navigation'
import { CheckMenu, CheckProgress, CheckSummary, DuplicateSummary } from './Lookup'
import { actionable, changeSelection, currentCopies, duplicateView, revealMode } from './duplicateView'
import { checking, checkDescription, documentIndex, displayCount, duplicateLabel, forBrowsing, knownCount, listChanged, mixedAssets, summaryLabel, systemFileNotice } from './observations'
import type { Notebook, UsageScope, UsageService } from './usage'
import { hasUsageFilters, matchesUsage, noUsageFilters, outdatedZero, sources, statuses, type UsageFilters } from './usageFilters'
import { Details, FileIcon, References } from './Details'
import { Preview } from './Preview'
import { bytes, date } from './format'
import { CopyField } from './CopyField'
import { orderedSelection, resourceLinks } from './resourceLinks'

const modes = [['flat', '全部', List], ['folder', '文件夹', Folders], ['document', '文档', FileText], ['duplicates', '重复', Files]] as const
type Filters = FileFilters & UsageFilters
const noFilters: Filters = { ...noFileFilters, ...noUsageFilters }
const columns: [SortKey, string][] = [['label', '名称'], ['ext', '扩展名'], ['size', '大小'], ['updated', '修改时间'], ['references', '引用']]
type FileOverlay = { kind: 'menu' | 'properties' | 'preview'; file: Asset; x: number; y: number }
type FolderOverlay = { kind: 'folder'; path: string; x: number; y: number }
type Popup = { kind: 'filters' | 'check' | 'summary' | 'duplicates' } | FileOverlay | FolderOverlay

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

export function Browser({ app, title, usage, inbox }: { app: App; title: string; usage: UsageService; inbox: Inbox }) {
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
  const migrating = !!state.migration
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
  function select(path: string, multiple: boolean) {
    const next = changeSelection(active, path, multiple, view?.context)
    setInspect(next.inspect)
    setSelection(next.selection)
  }
  function start(scope: UsageScope, target = currentFile) {
    dismiss()
    if (busy) return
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
    if (shown) onShown(shown)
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
        showMessage('资源路径已失效或存在歧义，未复制', 3000, 'error')
        return
      }
      if (clipboard) clipboard.setData('text/plain', text)
      else await navigator.clipboard.writeText(text)
      showMessage(inlineImages ? '已复制 ' + targets.length + ' 个资源引用' : '已复制 Markdown 链接', 1500)
    } catch {
      showMessage('复制失败，请检查剪贴板权限', 3000, 'error')
    }
  }
  async function activate(file: Asset) {
    if (file.unavailable) return details(file)
    opening.current?.abort()
    const request = new AbortController()
    opening.current = request
    try {
      const info = file.local == null ? await sizes.resolve(file) : file
      if (request.signal.aborted || usage.getSnapshot().availability?.has(file.path)) return
      const tab = openFile(app, info)
      if (!tab) details(info)
      else await tab
    } catch {
      if (!request.signal.aborted) details(file)
    }
  }
  function preview(file: Asset, event: MouseEvent) {
    if (file.unavailable || (popup && popup.kind !== 'preview')) return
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
    const title = checkDescription(checked) + (changed ? '\n发现更新的引用线索，请重新查询' : '')
    return <div title={notice ? title + '\n' + notice : title} className="usage-count">
      {pending.has(path) && '… '}
      {changed ? <small>新线索</small> : <>{checked?.historical && <small>历史 </small>}{displayCount(checked)}</>}
    </div>
  }

  function renderRow({ group, depth, file: asset }: Row, index: number) {
    const GroupIcon = view ? Copy : mode === 'folder' ? Folder : FileText
    const closed = collapsed.has(group.key)
    const documentGroup = mode === 'document'
    const split = documentGroup ? group.title.lastIndexOf('/') : -1
    if (!asset) return <button className="group-heading" data-row={index} aria-expanded={!closed} title={mode === 'folder' ? group.key : group.title}
          onContextMenu={mode !== 'folder' ? undefined : event => contextMenu(event, { kind: 'folder', path: group.key })}
          style={{ paddingLeft: 10 + Math.min(depth * 16, 80) }} onClick={() => setCollapsed(toggle(collapsed, group.key))}>
          <ChevronRight /><GroupIcon /><span>{group.title.slice(split + 1) || group.title}</span>
          {split > 0 && <small className="doc-parent">{group.title.slice(0, split)}</small>}
          <small className="group-count">{group.count ?? group.files.length}{view ? ' 份' : documentGroup && ' 个文件'}</small>
        </button>
    const live = byPath.get(asset.path)!
    const file = sizes.merge({ ...live, detail: asset.detail })
    const notice = systemFileNotice(file)
    const context = view?.context.has(file.path)
    return <div className="grid-row asset" data-row={index} role="option" data-context={context}
        aria-selected={active.has(file.path)} aria-current={inspected?.path === file.path} tabIndex={0}
        onClick={event => {
          event.currentTarget.focus()
          select(file.path, event.ctrlKey || event.metaKey)
        }}
        onDoubleClick={() => void activate(file)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            if (event.key === ' ') select(file.path, true)
            else if (event.altKey) details(file)
            else void activate(file)
          }
        }}
        onContextMenu={event => contextMenu(event, { kind: 'menu', file })}>
        <div className="filename" style={{ paddingLeft: documentGroup ? 48 : 10 + Math.min(80, depth * 16 + (group.key ? 20 : 0)) }}>
          <span className="file-icon" onMouseEnter={event => preview(file, event)} onMouseLeave={leave}
            title={file.unavailable && (file.observed ? file.unavailable + ' · ' + date(file.observed) : '等待重新筛选')}>
            {file.unavailable === '缺失' ? <FileWarning className="missing-icon" role="img" aria-label="缺失" />
              : file.unavailable ? <FileQuestionMark role="img" aria-label="文件状态未确定" /> : <FileIcon file={file} />}
          </span>
          <span title={file.path}>{file.label}</span>{file.detail && <small title={file.detail}>{file.detail}</small>}
          {notice && <small title={notice}>思源数据</small>}
          {context && <small className="context-label">仅供对比</small>}
        </div>
        <div>{file.ext || '—'}</div><div>{file.unavailable ? '—' : sizes.get(file.path) ? bytes(file.size) : '…'}</div><div>{date(file.updated)}</div>
        {usageCell(file.path, notice)}
      </div>
  }

  const activeFile = popup && 'file' in popup && byPath.get(popup.file.path)
  const report = state.duplicates
  const comparing = busy && state.scope === 'duplicates'
  const references = inspected ? [inspected] : selected
  return <main ref={root} aria-label={title} onPointerDownCapture={stopReveal} onWheelCapture={stopReveal} onKeyDownCapture={stopReveal}>
    <nav inert={!!state.migration}>
      {modes.map(([value, label, Icon]) => <button key={value} title={label} aria-label={label}
        aria-pressed={mode === value} onClick={() => setMode(value)}><Icon /><span>{label}</span></button>)}
      <div className="search"><Search /><input type="text" aria-label="搜索文件或文档" placeholder="搜索文件或文档" value={search}
        onChange={event => { apply(state); setSearch(event.target.value) }} />
        {search && <button aria-label="清空搜索" title="清空搜索" onClick={() => { apply(state); setSearch('') }}><X /></button>}
      </div>
      <button className="filter-toggle" title="筛选" aria-label="筛选" aria-pressed={!!filterCount || popup?.kind === 'filters'}
        onClick={() => setPopup(popup?.kind === 'filters' ? undefined : { kind: 'filters' })}>
        <SlidersHorizontal />{filterCount || null}</button>
      <button title="刷新文件和索引，不执行完整查询" aria-label="刷新" onClick={() => { apply(state); reload() }}><RefreshCw /></button>
      <button className="query-toggle" title="检查引用、缺失和重复文件" aria-label="检查" aria-expanded={popup?.kind === 'check'}
        onClick={() => setPopup(popup?.kind === 'check' ? undefined : { kind: 'check' })}><Link2 /><span>检查</span></button>
      <button title="引用线索" aria-label="引用线索" aria-pressed={showPane} onClick={() => togglePane(!showPane)}><PanelRight /></button>
    </nav>
    <div className="body" inert={!!state.migration}>
      <div className="table">
        <div className="grid-row headings">
          {columns.map(([key, label]) => <button key={key}
            title={key === 'references' ? '直接引用数。≥ 表示未查全，— 表示尚无确定计数。悬停数字查看时间。' : undefined}
            onClick={() => {
            apply(state)
            setAsc(key === sort ? !asc : key === 'label' || key === 'ext')
            setSort(key)
          }}>{label}{key === sort && (asc ? <ArrowUp /> : <ArrowDown />)}</button>)}
        </div>
        <VirtualRows list={list} groups={grouped} mode={mode} collapsed={collapsed} renderRow={renderRow} onWindow={sizes.window}
          reveal={shown === reveal ? reveal : undefined} onRevealed={waiting || pendingSizes ? undefined : stopReveal}
          onCopy={event => {
            if (!selected.length) return
            event.preventDefault()
            event.stopPropagation()
            void copyLinks(selected, true, event.clipboardData)
          }}
          onScroll={() => { if (!popup || popup.kind === 'preview' || popup.kind === 'folder' || popup.kind === 'menu') dismiss() }}>
          {view ? !grouped.length && <p>{comparing ? '正在检查重复文件…'
            : !report ? '尚未检查，请在“检查”中选择“检查重复文件”'
            : message || (copies.members.size ? '没有符合条件的重复文件'
              : copies.stale ? '当前没有可显示的重复组'
              : report.canceled || report.gaps.length ? '已检查的文件中尚未确认重复组' : '未发现重复文件')}</p>
            : !files.length && <p>{message || (pendingSizes ? '正在读取文件大小…' : assets.length ? '没有符合条件的文件' : '资源目录为空')}</p>}
        </VirtualRows>
      </div>
      {showPane && <References files={references} context={{ state, docs, databases: byDatabase, jump }}
        query={() => start(references.length === 1 ? 'current' : 'selected', references[0])}
        status={indexMessage} width={narrow ? overlayWidth ?? pane.width : pane.width}
        resize={resize} close={() => togglePane(false)} />}
    </div>
    <footer inert={!!state.migration}><span>{(loading || pendingSizes) && '暂列 '}{view
      ? '命中 ' + view.paths.size + ' 个 · 共显示 ' + (view.paths.size + view.context.size) + ' 份'
      : files.length + ' 个文件'}{selected.length > 0 && ' · 已选 ' + selected.length}{total && ' · ' + total}</span>
      {scan && !complete && !!assets.length && <span role="status">正在读取文件大小 {measured}/{assets.length}
        {pendingSizes && ' · 完成后应用' + (sizeFilter ? '筛选' : '排序')}</span>}
      {(sizeError || dateError) && <span role="alert">{sizeError || dateError}，该范围未生效</span>}
      {message && <span>{message}</span>}
      {view && !loading && copies.stale && <span>文件已变化，部分结果已隐藏，请重新检查</span>}
      {view && report && (busy || state.scope !== 'duplicates') &&
        <button className="query-toggle reapply" onClick={() => setPopup({ kind: 'duplicates' })}>
          {comparing && '上次 · '}{duplicateLabel(report)}
        </button>}
      {changed && <button className="reapply" onClick={() => apply(state)}>应用最新检查结果</button>}
      {busy ? <CheckProgress state={state} cancel={usage.cancel} />
        : state.scope ? <button className="query-toggle result-summary" title="查看检查详情"
          onClick={() => setPopup(popup?.kind === 'summary' || popup?.kind === 'duplicates'
            ? undefined : { kind: state.scope === 'duplicates' ? 'duplicates' : 'summary' })}>{summary}</button>
          : <span>{indexMessage || (state.memoryOnly ? '查询记录仅在内存中保留' : state.latest.size ? '已载入历史记录' : '索引及数据库线索 · 尚未完整查询')}</span>}
    </footer>
    {state.migration && <MigrationDialog state={state.migration} usage={usage} />}
    {popup?.kind === 'check' && <CheckMenu state={state} current={currentFile} size={selected.length} total={choices.length}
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
      migrate={busy || activeFile.unavailable || sizes.merge(activeFile).local === false ? undefined : () => {
        dismiss()
        void usage.previewMigration({ path: activeFile.path })
      }}
      query={busy ? undefined : () => start('current', activeFile)}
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
  function choice(value: string) {
    return <button key={value} aria-pressed={filters.types.has(value)}
      onClick={() => change({ ...filters, types: toggle(filters.types, value) })}>
      {value.startsWith('.') ? value.slice(1) || '无扩展名' : value}
    </button>
  }
  function field(key: 'minimum' | 'maximum' | 'from' | 'through', label: string) {
    const size = key === 'minimum' || key === 'maximum'
    return <input type={size ? 'number' : 'date'} min={size ? 0 : undefined} step={size ? 'any' : undefined}
      aria-label={label} aria-invalid={!!(size ? sizeError : dateError)} placeholder={label} value={filters[key]}
      onChange={e => change({ ...filters, [key]: e.target.value, [size ? 'unknownSize' : 'unknownDate']: false })} />
  }
  return <div className="popup filters">
    <header>筛选<button onClick={() => change(noFilters)}>重置</button></header>
    <div className="choices">
      <small>文件状态</small>
      {(['全部', '存在', '缺失', '未确定'] as const).map(value => {
        const availability = value === '全部' ? undefined : value
        return <button key={value} aria-pressed={filters.availability === availability}
          onClick={() => change({ ...filters, availability })}>{value}</button>
      })}
    </div>
    <small>文件类型</small>
    <div className="choices">{types.map(choice)}</div>
    <small>扩展名</small>
    <div className="choices">{extensions.map(choice)}</div>
    <div className="filter-label">
      <small>文件大小</small>
      {(missingSize || filters.unknownSize) && <button aria-pressed={filters.unknownSize}
        onClick={() => change({ ...filters, minimum: '', maximum: '', unknownSize: !filters.unknownSize })}>仅大小未知</button>}
    </div>
    <div className="range size-range">
      {field('minimum', '最小值')}<small>至</small>{field('maximum', '最大值')}
      <select aria-label="大小单位" value={filters.unit} onChange={e => change({ ...filters, unit: e.target.value as Filters['unit'] })}>
        {Object.keys(units).map(unit => <option key={unit}>{unit}</option>)}
      </select>
    </div>
    {sizeError && <small role="alert">{sizeError}</small>}
    <div className="filter-label">
      <small>修改日期</small>
      {(missingDate || filters.unknownDate) && <button aria-pressed={filters.unknownDate}
        onClick={() => change({ ...filters, from: '', through: '', unknownDate: !filters.unknownDate })}>仅时间未知</button>}
    </div>
    <div className="range">
      {field('from', '开始日期')}<small>至</small>{field('through', '结束日期')}
    </div>
    {dateError && <small role="alert">{dateError}</small>}
    <div className="filter-label">
      <small>存放目录</small>
      <label><input type="checkbox" checked={filters.recursive}
        onChange={e => change({ ...filters, recursive: e.target.checked })} />包含子目录</label>
    </div>
    <input className="folder-filter" type="text" aria-label="存放目录" spellCheck={false}
      placeholder="输入或粘贴目录路径，如 assets/2026" value={filters.folder}
      onChange={e => change({ ...filters, folder: e.target.value })} />
    <div className="usage-filters">
      <div className="choices">
        <small>引用状态</small>
        {statuses.map(status => <button key={status} aria-pressed={filters.status === status}
          onClick={() => change({ ...filters, ...(status === '有引用' ? {} : noUsageFilters),
            status: filters.status === status ? '' : status })}>{status}</button>)}
      </div>
      <div className="choices">
        <small>引用来源</small>
        {sources.map(source => <button key={source} aria-pressed={filters.sources.has(source)}
          title={source === '题头图' ? '依据手动查询的题头图记录' : undefined}
          onClick={() => change({ ...filters, status: negative ? '' : filters.status,
            sources: toggle(filters.sources, source) })}>{source}</button>)}
      </div>
      <label><small>笔记本</small>
        <select aria-label="引用笔记本" title="数据库按已知嵌入位置匹配笔记本" value={filters.notebook}
          onChange={e => change({ ...filters, status: negative ? '' : filters.status, notebook: e.target.value })}>
          <option value="">全部笔记本</option>
          {filters.notebook && !books.some(book => book.id === filters.notebook) &&
            <option value={filters.notebook}>笔记本不可用</option>}
          {books.map(book => <option key={book.id} value={book.id}>
            {book.name}{book.closed && '（已关闭）'}
          </option>)}
        </select>
      </label>
      <p>{filters.sources.has('题头图') ? '题头图依据手动查询记录，筛选时不会自动查询。'
        : '按已有线索和查询记录筛选。仅查全且为零时列为无引用。'}</p>
    </div>
  </div>
}
function FolderMenu({ popup }: { popup: FolderOverlay }) {
  const { panel } = usePopupPosition(popup)
  return <div ref={panel} className="popup menu">
    <CopyField label="目录路径" value={popup.path} caption="复制目录路径" />
  </div>
}

function FilePopup({ popup, sizes, close, details, enter, leave, query, migrate, copy, selection, open }: {
  sizes: SizeQueue
  popup: FileOverlay; close: () => void; details: (file: Asset) => void; query?: () => void; migrate?: () => void
  copy: (targets: Asset[], inlineImages: boolean) => void; selection: Asset[]
  open: (file: Asset) => void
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
    role={kind === 'properties' ? 'dialog' : undefined} aria-label={kind === 'properties' ? '属性' : undefined}>
    {kind === 'menu' && <>
      <button disabled={selection.some(item => !!item.unavailable)} onClick={() => copy(selection, true)}>复制为资源引用<small>{selection.length > 1 ? selection.length + ' 项' : 'Ctrl+C'}</small></button>
      <button disabled={!query} onClick={query}>查询此文件的引用<Link2 /></button>
      <button disabled={!migrate} onClick={migrate}>按月迁移此文件<FolderInput /></button>
      <CopyField label="文件名" value={file.name} caption="复制文件名" />
      <CopyField label="资源路径" value={file.path} caption="复制资源路径" />
      <button disabled={!!file.unavailable || selection.some(item => !!item.unavailable)} onClick={() => copy([file], false)}>复制 Markdown 链接</button>
      <button onClick={() => details(file)}>属性<small>Alt+Enter</small></button>
    </>}
    {kind === 'properties' && <>
      <header onPointerDown={startDrag}>
        属性<button aria-label="关闭属性" onClick={close}><X /></button>
      </header>
      <div className="property-body"><Details file={info} /></div>
    </>}
    {kind === 'preview' && <Preview file={info} open={() => { close(); open(info) }} />}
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
