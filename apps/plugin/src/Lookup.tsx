import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Database as DatabaseIcon, FileText, LoaderCircle, X } from 'lucide-react'
import type { Asset, BlockLocation, Database } from './assets'
import { date, excerptText } from './format'
import { checking, displayCount, duplicateLabel, scopeNames } from './observations'
import type { Observation, UsageScope, UsageSnapshot } from './usage'

type StatusProps = { state: UsageSnapshot; cancel: () => void }

export function Elapsed({ started }: { started: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - started) / 1000))
  return <time title="已用时间" aria-live="off">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>
}

function progressText({ progress, scope, status }: UsageSnapshot) {
  if (status === 'canceling') return '正在取消…'
  if (!progress || !scope) return '正在查询…'
  const { phase, count } = progress
  if (phase === 'sizes') return '检查重复 · 核实 ' + count + ' 个文件的大小'
  if (phase === 'compare') return '检查重复 · 比较 ' + count + ' 个候选文件'
  if (phase === 'discovery') return scopeNames[scope] + ' · 收集路径…'
  if (phase === 'verification') return '核实文件状态 · ' + count + ' 个路径'
  if (phase === 'inventory') return count ? '清点目录 · 已发现 ' + count + ' 个文件' : '正在清点资源目录…'
  if (phase === 'notebooks') return '正在读取笔记本列表…'
  return scopeNames[scope] + ' · 核对引用' + (scope === 'current' ? '' : '（' + count + ' 个文件）')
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
    <button disabled={stopping} onClick={cancel}>取消</button>
  </ProgressPanel>
}

export function CheckMenu({ state, current, size, total, partial, start, cancel }: StatusProps & {
  current?: Asset; size: number; total: number; partial: boolean
  start: (scope: UsageScope) => void
}) {
  if (checking(state)) return <div className="popup check-menu"><CheckProgress state={state} cancel={cancel} /></div>
  return <div className="popup check-menu">
    <small>查询引用</small>
    <button disabled={!current} title={current?.path} onClick={() => start('current')}>
      当前文件<small>{current?.label || '未选择'}</small>
    </button>
    <button disabled={!size} onClick={() => start('selected')}>已选文件<small>{size} 个</small></button>
    <button onClick={() => start('all')} title="重新读取整个 assets 目录，不受当前搜索和筛选影响">
      全部资源<small>{partial ? '重新读取目录' : '不限筛选 · ' + total + ' 个'}</small>
    </button>
    <small>全工作空间 · 不限筛选</small>
    <button onClick={() => start('quick')}>快速检查缺失<small>打开的笔记本</small></button>
    <button onClick={() => start('full')}>完整检查缺失<small>含已关闭和数据库</small></button>
    <button onClick={() => start('combined')}>检查引用与缺失<small>全部资源</small></button>
    <p>检查已保存的普通笔记本（含已关闭）和数据库，可能需要一些时间。</p>
    <button onClick={() => start('duplicates')}>检查重复文件<small>全部本地文件 · 只读</small></button>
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
      显示更多（剩余 {items.length - limit} 个）
    </button>}
  </>
}

export function DuplicateSummary({ report, close, show }: {
  report: NonNullable<UsageSnapshot['duplicates']>; close: () => void; show: () => void
}) {
  return <div className="popup check-summary" role="dialog" aria-label="重复检查详情">
    <header>重复检查详情<button aria-label="关闭详情" onClick={close}><X /></button></header>
    <strong>{duplicateLabel(report)}</strong>
    <p>清点到 {report.total} 个文件。仅记录检查时内容一致的本地文件，文件变化后请重新检查。</p>
    {report.canceled && <p>检查已取消，仅保留已确认的比较，剩余文件未查完。</p>}
    {!!report.gaps.length && <Disclosure summary={'未查全原因（' + report.gaps.length + '）'}>
      <ReferenceRows items={report.gaps}>{(reason, i) => <small key={i}>{reason}</small>}</ReferenceRows>
    </Disclosure>}
    <button className="reapply" onClick={show}>查看重复文件<ArrowUpRight /></button>
  </div>
}

export function CheckSummary({ state, close }: { state: UsageSnapshot; close: () => void }) {
  const { complete, excluded, reasons } = useMemo(() => summarize(state), [state])
  return <div className="popup check-summary" role="dialog" aria-label="查询详情">
    <header>查询详情<button aria-label="关闭详情" onClick={close}><X /></button></header>
    <strong>{state.scope && scopeNames[state.scope]} · {state.status === 'canceled' ? '已取消' : '查询结束'}</strong>
    {state.discovery && <>
      <p>{state.scope === 'quick' ? '仅从已打开的笔记本发现缺失线索，未检查关闭的笔记本和独立数据库中的新路径。'
        : '从打开的笔记本、已关闭的普通笔记本文档和数据库发现线索。仅识别支持的链接及资源字段。'}</p>
      <p>候选 {state.discovery.candidates} 个 · 本次确认缺失 {state.discovery.missing} 个</p>
      {!!state.discovery.unresolved.length && <Disclosure summary={'文件状态未确定（' + state.discovery.unresolved.length + '）'}>
        <ReferenceRows items={state.discovery.unresolved}>{path => <small key={path}>{path}</small>}</ReferenceRows>
      </Disclosure>}
    </>}
    <p>{date(state.time)} · 引用核对 {complete} 个已查全，{state.paths.length - complete} 个未查全</p>
    {state.issues.filter(reason => !reasons.has(reason)).map(reason => <p key={reason}>{reason}</p>)}
    {[...reasons].map(([reason, paths]) => <Disclosure key={reason} summary={reason + '（' + paths.length + '）'}>
      <ReferenceRows items={paths}>{path => <small key={path}>{path}</small>}</ReferenceRows>
    </Disclosure>)}
    {!!excluded.size && <p>未纳入的加密笔记本　{[...excluded].join('、')}</p>}
    {state.memoryOnly && <p>本次记录仅在内存中保留。</p>}
    <p>依据查询时已保存的正文、题头图和数据库。查询期间的编辑可能尚未反映。</p>
  </div>
}

export type LookupContext = {
  state: UsageSnapshot
  databases: ReadonlyMap<string, Database>
  docs: ReadonlyMap<string, BlockLocation>
  jump: (id: string, box: string) => void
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
        <small>{multiple ? links.length + ' 处' : links[0].kind}</small>
      </span>
      {path && <small>{path}</small>}
      {!multiple && links[0].excerpt && <span className="excerpt">{links[0].excerpt}</span>}
      {closed && <small>笔记本已关闭</small>}
    </span>
  </>
  return <>
    {multiple && <div className="reference-row">{heading}</div>}
    <ReferenceRows items={links}>{({ kind, target, excerpt }, i) =>
      <button key={i} className={multiple ? 'reference-hit' : 'reference-row'}
        title={[path, name, kind, excerpt, target].filter(Boolean).join('\n')}
        disabled={!target || disabled} onClick={() => open(target)}>
        {multiple ? <><small>{i + 1}</small><span>{excerpt || kind}</span>
          {excerpt && kind !== '正文' && kind !== '线索' && <small>{kind}</small>}</> : heading}
        <ArrowUpRight />
      </button>}</ReferenceRows>
  </>
}

export function DatabaseRow({ name, detail, title }: { name: string; detail: string; title: string }) {
  return <div className="reference-row" title={title}>
    <DatabaseIcon />
    <span className="reference-text">
      <span className="reference-title"><strong>{name}</strong><small>数据库</small></span>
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
      <span>{count === '—' ? '尚无已确认引用' : count + ' 处引用'} · {complete ? '已查全' : '未查全'}</span>
      <time>{date(time)}</time>
    </div>
    {!!issues.length && <details className="issues"><summary>未查全原因（{issues.length}）</summary>
      {issues.map(reason => <p key={reason}>{reason}</p>)}</details>}
    {!!excluded.length && <p>未纳入的加密笔记本　{excluded.join('、')}</p>}
    {complete && !notes.length && !values.length && <p>
      {file.databases.length || file.documents.size
        ? '查询时未发现直接引用。快速线索中有关联记录，可切换核对或重新查询。'
        : '此次查询在普通笔记本和数据库中未找到直接引用。'}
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
      const detail = (field ? '字段 · ' + field : '单元格') + (values.length > 1 ? ' · ' + value.valueID.slice(-7) : '')
      return <Fragment key={value.avID + '/' + value.valueID}>
        <DatabaseRow name={db?.name || context.state.databaseNames?.get(value.avID) || value.avID}
          detail={detail} title={value.avID + '\n' + value.valueID} />
        {!value.owners.length && <p>暂无已知嵌入位置</p>}
        <ReferenceRows items={value.owners}>{owner => {
          const blocks = db?.embeddings.filter(x => x.root_id === owner.rootID && x.box === owner.notebook)
          const links = blocks?.length ? blocks.map(block => ({ target: block.block_id, kind: '嵌入位置' }))
            : [{ target: owner.rootID, kind: '嵌入文档' }]
          return <Targets key={owner.notebook + '/' + owner.rootID} context={context} owner={owner} links={links} />
        }}</ReferenceRows>
      </Fragment>
    }}</ReferenceRows>
    {values.some(value => value.owners.length) && <p>嵌入位置不重复计数，视图可能隐藏该字段。</p>}
  </>
}
