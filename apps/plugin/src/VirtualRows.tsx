import { memo, useLayoutEffect, useMemo, useState, type ClipboardEvent, type ReactNode, type RefObject } from 'react'
import type { Group, Mode } from './assets'
import { layout, mountedRanges, revealPosition, rowWindow, type Row } from './rows'
import type { Reveal } from './editor'
import { ThumbnailQueue, thumbnailQueue } from './thumbnailQueue'

type RenderRow = (row: Row, index: number) => ReactNode

// Scroll offsets belong to this window. The parent replaces renderRow when
// selection, measurements or other browser state changes.
const MountedRow = memo(function MountedRow({ row, index, render }: { row: Row; index: number; render: RenderRow }) {
  return render(row, index)
})

export function VirtualRows({ groups, mode, collapsed, list, renderRow, onWindow, onScroll, onCopy, children, reveal, onRevealed, focusPath, onFocused }: {
  focusPath?: string
  onFocused?: () => void
  reveal?: Reveal
  onRevealed?: () => void
  groups: Group[]
  mode: Mode
  collapsed: Set<string>
  list: RefObject<HTMLDivElement | null>
  renderRow: RenderRow
  onWindow: (paths: string[]) => void
  onScroll: () => void
  onCopy: (event: ClipboardEvent) => void
  children: ReactNode
}) {
  const { rows, offsets, positions } = useMemo(() => layout(groups, mode, collapsed), [groups, mode, collapsed])
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(0)
  const [focus, setFocus] = useState<string>()
  const [thumbnails] = useState(thumbnailQueue)
  useLayoutEffect(() => () => thumbnails.clear(), [thumbnails])
  useLayoutEffect(() => {
    const node = list.current!
    function measure() {
      setTop(node.scrollTop)
      setHeight(node.clientHeight)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [list, rows])
  const { start, end } = rowWindow(offsets, top, height)
  useLayoutEffect(() => {
    if (!reveal || reveal.signal.aborted || !height) return
    const node = list.current!
    const position = revealPosition(rows, offsets, reveal.file.path, node.scrollTop, height)
    if (!position) return
    node.scrollTo({ top: position.top })
    setTop(node.scrollTop)
    onRevealed?.()
  }, [list, reveal, rows, offsets, height, onRevealed])
  // Pin the destination for this render so even a distant row exists before focus moves.
  const destination = focusPath ? revealPosition(rows, offsets, focusPath, top, height) : undefined
  useLayoutEffect(() => {
    if (!focusPath) return
    const node = list.current!
    const row = destination && node.querySelector<HTMLElement>(`[data-row="${destination.index}"]`)
    if (destination && row) {
      node.scrollTo({ top: destination.top })
      setTop(node.scrollTop)
    }
    const target = row ?? node
    target.focus({ preventScroll: true })
    onFocused?.()
  }, [list, focusPath, destination, onFocused])
  const visible = rowWindow(offsets, top, height, 0)
  useLayoutEffect(() => {
    const ordered = rows.slice(visible.start, end).concat(rows.slice(start, visible.start))
    onWindow(ordered.flatMap(row => row.file ? [row.file.path] : []))
  }, [onWindow, rows, start, end, visible.start])

  const content: ReactNode[] = []
  let cursor = 0
  function spacer(to: number) {
    if (cursor < to) content.push(<div aria-hidden key={'gap:' + to} style={{ height: offsets[to] - offsets[cursor] }} />)
  }
  const focusedIndex = destination?.index ?? (focus == null ? undefined : positions.get(focus))
  for (const range of mountedRanges(rows.length, { start, end }, focusedIndex)) {
    spacer(range.start)
    for (let i = range.start; i < range.end; i++) {
      const row = rows[i]
      content.push(<MountedRow key={row.key} row={row} index={i} render={renderRow} />)
    }
    cursor = range.end
  }
  spacer(rows.length)
  return <div className={mode === 'document' ? 'rows document-group' : 'rows'} ref={list}
    role="listbox" tabIndex={-1} aria-multiselectable="true" onCopy={onCopy}
    onFocus={event => setFocus(rows[Number(event.target.dataset.row)]?.key)}
    onBlur={() => setFocus(undefined)}
    onScroll={event => { thumbnails.pause(); setTop(event.currentTarget.scrollTop); onScroll() }}>
    <ThumbnailQueue value={thumbnails}>{content}</ThumbnailQueue>
    {children}
  </div>
}
