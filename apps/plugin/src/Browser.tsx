import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, FileText, Folder, Folders, List, PanelRight, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import type { App } from 'siyuan'
import { groups, results, retainSelection, type Asset, type Group, type Mode, type SortKey } from './assets'
import { useWorkspace } from './useWorkspace'
import { metadata } from './workspace'
import { openFile } from './navigation'
import { Details, FileIcon, References } from './Details'
import { bytes, date } from './format'
import { CopyField } from './CopyField'

const modes = [['flat', '全部', List], ['folder', '文件夹', Folders], ['document', '文档', FileText]] as const
const columns: [SortKey, string][] = [['label', '名称'], ['ext', '扩展名'], ['size', '大小'], ['updated', '修改时间'], ['documents', '关联文档']]
type Popup = { kind: 'filters' } | { kind: 'menu' | 'properties' | 'preview'; file: Asset; x: number; y: number }

function toggle<T>(values: Set<T>, key: T) {
  const next = new Set(values)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

export function Browser({ app, title }: { app: App; title: string }) {
  const { assets, message, indexMessage, loading, waiting, refresh, reload } = useWorkspace()
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(new Set<string>())
  const [mode, setMode] = useState<Mode>('flat')
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const [sort, setSort] = useState<SortKey>('updated')
  const [asc, setAsc] = useState(false)
  const [selection, setSelection] = useState(new Set<string>())
  const [pane, setPane] = useState(true)
  const [narrow, setNarrow] = useState(false)
  const [overlay, setOverlay] = useState(false)
  const showPane = narrow ? overlay : pane
  const togglePane = narrow ? setOverlay : setPane
  const [width, setWidth] = useState(262)
  const [popup, setPopup] = useState<Popup>()
  const root = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const timer = useRef<number>(0)
  const opening = useRef<AbortController | null>(null)
  const files = useMemo(() => results(assets, search, filters, sort, asc), [assets, search, filters, sort, asc])
  const selected = files.filter(file => selection.has(file.path))
  const grouped = useMemo(() => groups(files, mode, search), [files, mode, search])
  const extensions = [...new Set(assets.map(file => file.ext))].sort()
  const categories = [...new Set(assets.map(file => file.category))]
  const counted = selected.length ? selected : files
  const total = counted.length && counted.every(file => file.size != null)
    ? bytes(counted.reduce((sum, file) => sum + file.size!, 0)) : ''

  if (!waiting && selection.size !== selected.length) setSelection(retainSelection(files, selection))
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 525))
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    list.current?.scrollTo(0, 0)
  }, [search, filters, sort, asc, mode, refresh])
  useEffect(() => () => opening.current?.abort(), [refresh])

  function dismiss() {
    window.clearTimeout(timer.current)
    setPopup(undefined)
  }
  useEffect(() => {
    const doc = root.current!.ownerDocument
    function outside(event: PointerEvent) {
      if (!event.composedPath().some(el => el instanceof Element && el.matches('.popup,.filter-toggle'))) dismiss()
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') dismiss()
    }
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('keydown', escape, true)
    return () => {
      window.clearTimeout(timer.current)
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('keydown', escape, true)
    }
  }, [])

  function details(file: Asset) {
    setPopup({ kind: 'properties', file, x: 0, y: 0 })
  }
  async function activate(file: Asset) {
    opening.current?.abort()
    const request = new AbortController()
    opening.current = request
    try {
      const info = file.local == null ? { ...file, ...await metadata(file, request.signal) } : file
      if (request.signal.aborted) return
      const tab = openFile(app, info)
      if (!tab) details(info)
      else await tab
    } catch {
      if (!request.signal.aborted) details(file)
    }
  }
  function preview(file: Asset, event: MouseEvent) {
    if (popup && popup.kind !== 'preview') return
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

  function renderGroup(group: Group, depth = 0): React.ReactNode {
    const GroupIcon = mode === 'folder' ? Folder : FileText
    const closed = collapsed.has(group.key)
    const documentGroup = mode === 'document'
    const split = documentGroup ? group.title.lastIndexOf('/') : -1
    return <div key={group.key} className={documentGroup ? 'document-group' : undefined}>
      {group.key && <button className="group-heading" aria-expanded={!closed} title={group.title}
        style={{ paddingLeft: 10 + depth * 16 }} onClick={() => setCollapsed(toggle(collapsed, group.key))}>
        <ChevronRight /><GroupIcon /><span>{group.title.slice(split + 1) || group.title}</span>
        {split > 0 && <small className="doc-parent">{group.title.slice(0, split)}</small>}
        <small className="group-count">{group.count ?? group.files.length}{documentGroup && ' 个文件'}</small>
      </button>}
      {!closed && group.children?.map(child => renderGroup(child, depth + 1))}
      {!closed && group.files.map(file => <div className="grid-row asset" key={file.path} role="option"
        aria-selected={selection.has(file.path)} tabIndex={0}
        onClick={event => {
          event.currentTarget.focus()
          setSelection(event.ctrlKey || event.metaKey ? toggle(selection, file.path) : new Set([file.path]))
        }}
        onDoubleClick={() => void activate(file)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            if (event.key === ' ') setSelection(toggle(selection, file.path))
            else if (event.altKey) details(file)
            else void activate(file)
          }
        }}
        onContextMenu={event => {
          event.preventDefault()
          event.stopPropagation()
          const rect = root.current!.getBoundingClientRect()
          setPopup({ kind: 'menu', file, x: event.clientX - rect.left, y: event.clientY - rect.top })
        }}>
        <div className="filename" style={{ paddingLeft: documentGroup ? 48 : 10 + Math.min(80, depth * 16 + (group.key ? 20 : 0)) }}>
          <span className="file-icon" onMouseEnter={event => preview(file, event)} onMouseLeave={leave}>
            <FileIcon file={file} />
          </span>
          <span title={file.path}>{file.label}</span>{file.detail && <small title={file.detail}>{file.detail}</small>}
        </div>
        <div>{file.ext || '—'}</div><div>{bytes(file.size)}</div><div>{date(file.updated)}</div>
        <div title="已知关联文档数，含数据库嵌入位置，尚未完整查询">{file.documents.size || '—'}</div>
      </div>)}
    </div>
  }

  return <main ref={root} aria-label={title}>
    <nav>
      {modes.map(([value, label, Icon]) => <button key={value} title={label} aria-label={label}
        aria-pressed={mode === value} onClick={() => setMode(value)}><Icon /><span>{label}</span></button>)}
      <div className="search"><Search /><input type="text" aria-label="搜索文件或文档" placeholder="搜索文件或文档" value={search}
        onChange={event => setSearch(event.target.value)} />
        {search && <button aria-label="清空搜索" title="清空搜索" onClick={() => setSearch('')}><X /></button>}
      </div>
      <button className="filter-toggle" title="筛选" aria-label="筛选" aria-pressed={!!filters.size || popup?.kind === 'filters'}
        onClick={() => setPopup(popup?.kind === 'filters' ? undefined : { kind: 'filters' })}>
        <SlidersHorizontal />{filters.size || null}</button>
      <button title="刷新" aria-label="刷新" onClick={reload}><RefreshCw /></button>
      <button title="引用线索" aria-label="引用线索" aria-pressed={showPane} onClick={() => togglePane(!showPane)}><PanelRight /></button>
    </nav>
    <div className="body">
      <div className="table">
        <div className="grid-row headings">
          {columns.map(([key, label]) => <button key={key} onClick={() => {
            setAsc(key === sort ? !asc : key === 'label' || key === 'ext')
            setSort(key)
          }}>{label}{key === sort && (asc ? <ArrowUp /> : <ArrowDown />)}</button>)}
        </div>
        <div className="rows" ref={list} role="listbox" aria-multiselectable="true"
          onScroll={() => { if (!popup || popup.kind === 'preview') dismiss() }}>
          {!loading && grouped.map(group => renderGroup(group))}
          {!files.length && <p>{message || (assets.length ? '没有符合条件的文件' : '资源目录为空')}</p>}
        </div>
      </div>
      {showPane && <References files={selected} app={app} status={indexMessage} width={width} resize={setWidth} close={() => togglePane(false)} />}
    </div>
    <footer><span>{files.length} 个文件{selected.length > 0 && ' · 已选 ' + selected.length}{total && ' · ' + total}</span>
      {message && <span>{message}</span>}<span title={indexMessage}>{indexMessage || '索引及数据库线索 · 尚未完整查询'}</span></footer>
    {popup?.kind === 'filters' && <div className="popup filters">
      <header>筛选<button onClick={() => setFilters(new Set())}>重置</button></header>
      <small>文件类型</small>
      <div>{categories.map(category => <button key={category} aria-pressed={filters.has(category)}
        onClick={() => setFilters(toggle(filters, category))}>{category}</button>)}</div>
      <small>扩展名</small>
      <div>{extensions.map(ext => <button key={ext} aria-pressed={filters.has('.' + ext)}
        onClick={() => setFilters(toggle(filters, '.' + ext))}>{ext || '无扩展名'}</button>)}</div>
    </div>}
    {popup && popup.kind !== 'filters' && <FilePopup key={popup.kind + ':' + popup.file.path} popup={popup} close={dismiss} details={details} leave={leave}
      enter={() => window.clearTimeout(timer.current)} />}
  </main>
}

function FilePopup({ popup, close, details, enter, leave }: {
  popup: Exclude<Popup, { kind: 'filters' }>; close: () => void; details: (file: Asset) => void
  enter: () => void; leave: () => void
}) {
  const { kind, x, y, file } = popup
  const [info, setInfo] = useState(file)
  const panel = useRef<HTMLDivElement>(null)
  const position = useRef<{ left: number; top: number } | null>(null)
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
  useEffect(() => {
    if (file.size != null || kind === 'menu') return
    const request = new AbortController()
    metadata(file, request.signal).then(data => {
      if (!request.signal.aborted) setInfo({ ...file, ...data })
    }).catch(() => {})
    return () => request.abort()
  }, [file, kind])
  return <div ref={panel} className={'popup ' + kind} onMouseEnter={enter} onMouseLeave={leave}
    role={kind === 'properties' ? 'dialog' : undefined} aria-label={kind === 'properties' ? '属性' : undefined}>
    {kind === 'menu' && <>
      <CopyField label="文件名" value={file.name} caption="复制文件名" />
      <CopyField label="资源路径" value={file.path} caption="复制资源路径" />
      <button onClick={() => details(file)}>属性<small>Alt+Enter</small></button>
    </>}
    {kind === 'properties' && <>
      <header onPointerDown={startDrag}>
        属性<button aria-label="关闭属性" onClick={close}><X /></button>
      </header>
      <div className="property-body"><Details file={info} hover={false} /></div>
    </>}
    {kind === 'preview' && <Details file={info} hover />}
  </div>
}

function placePopup(dialog: HTMLElement, x: number, y: number) {
  const bounds = dialog.parentElement!
  const left = Math.max(6, Math.min(x, bounds.clientWidth - dialog.offsetWidth - 6))
  const top = Math.max(6, Math.min(y, bounds.clientHeight - dialog.offsetHeight - 6))
  dialog.style.left = left + 'px'
  dialog.style.top = top + 'px'
  return { left, top }
}
