import { Fragment, useLayoutEffect, useMemo, useState, type ClipboardEvent, type ReactNode, type RefObject } from 'react'
import type { Group, Mode } from './assets'
import { layout, mountedRanges, revealOffset, rowWindow, type Row } from './rows'
import type { Reveal } from './editor'

export function VirtualRows({ groups, mode, collapsed, list, renderRow, onWindow, onScroll, onCopy, children, reveal, onRevealed }: {
  reveal?: Reveal
  onRevealed?: () => void
  groups: Group[]
  mode: Mode
  collapsed: Set<string>
  list: RefObject<HTMLDivElement | null>
  renderRow: (row: Row, index: number) => ReactNode
  onWindow: (paths: string[]) => void
  onScroll: () => void
  onCopy: (event: ClipboardEvent) => void
  children: ReactNode
}) {
  const { rows, offsets, positions } = useMemo(() => layout(groups, mode, collapsed), [groups, mode, collapsed])
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(0)
  const [focus, setFocus] = useState<string>()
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
    const offset = revealOffset(rows, offsets, reveal.file.path, node.scrollTop, height)
    if (offset == null) return
    node.scrollTo({ top: offset })
    setTop(node.scrollTop)
    onRevealed?.()
  }, [list, reveal, rows, offsets, height, onRevealed])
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
  const focusedIndex = focus == null ? undefined : positions.get(focus)
  for (const range of mountedRanges(rows.length, { start, end }, focusedIndex)) {
    spacer(range.start)
    for (let i = range.start; i < range.end; i++) {
      const row = rows[i]
      content.push(<Fragment key={row.key}>{renderRow(row, i)}</Fragment>)
    }
    cursor = range.end
  }
  spacer(rows.length)
  return <div className={mode === 'document' ? 'rows document-group' : 'rows'} ref={list}
    role="listbox" aria-multiselectable="true" onCopy={onCopy}
    onFocus={event => setFocus(rows[Number(event.target.dataset.row)]?.key)}
    onBlur={() => setFocus(undefined)}
    onScroll={event => { setTop(event.currentTarget.scrollTop); onScroll() }}>
    {content}
    {children}
  </div>
}
