import { Fragment } from 'react'
import { ArrowUpRight, Database as DatabaseIcon, FileText, LoaderCircle, X } from 'lucide-react'
import type { Asset, BlockLocation, Database } from './assets'
import { date, excerptText } from './format'
import { checking, displayCount, scopeNames } from './observations'
import type { Observation, UsageScope, UsageSnapshot } from './usage'

type StatusProps = { state: UsageSnapshot; cancel: () => void }

export function CheckProgress({ state, cancel }: StatusProps) {
  const stopping = state.status === 'canceling'
  return <div className="check-progress" role="status">
    <LoaderCircle />
    <span>{stopping ? '正在取消…' : '正在查询' + (state.scope ? scopeNames[state.scope] : '') + '…'}</span>
    <button disabled={stopping} onClick={cancel}>取消</button>
  </div>
}

export function CheckMenu({ state, current, size, total, partial, start, cancel }: StatusProps & {
  current?: Asset; size: number; total: number; partial: boolean
  start: (scope: UsageScope) => void
}) {
  if (checking(state)) return <div className="popup check-menu"><CheckProgress state={state} cancel={cancel} /></div>
  return <div className="popup check-menu">
    <button disabled={!current} title={current?.path} onClick={() => start('current')}>
      当前文件<small>{current?.label || '未选择'}</small>
    </button>
    <button disabled={!size} onClick={() => start('selected')}>已选文件<small>{size} 个</small></button>
    <button onClick={() => start('all')} title="重新读取整个 assets 目录，不受当前搜索和筛选影响">
      全部资源<small>{partial ? '重新读取目录' : '不限筛选 · ' + total + ' 个'}</small>
    </button>
    <p>检查已保存的普通笔记本（含已关闭）和数据库，可能需要一些时间。</p>
  </div>
}

export function CheckSummary({ state, close }: { state: UsageSnapshot; close: () => void }) {
  const observations = state.paths.map(path => state.latest.get(path)).filter((o): o is Observation => !!o && !o.historical)
  const complete = observations.filter(item => item.complete).length
  const excluded = new Set(observations.flatMap(item => item.excluded))
  const reasons = new Map<string, string[]>()
  for (const item of observations) {
    for (const reason of item.issues) {
      const list = reasons.get(reason) ?? []
      list.push(item.path)
      reasons.set(reason, list)
    }
  }
  return <div className="popup check-summary" role="dialog" aria-label="查询详情">
    <header>查询详情<button aria-label="关闭详情" onClick={close}><X /></button></header>
    <strong>{state.scope && scopeNames[state.scope]} · {state.status === 'canceled' ? '已取消' : '查询结束'}</strong>
    <p>{date(state.time)} · {complete} 个已查全，{state.paths.length - complete} 个未查全</p>
    {state.issues.filter(reason => !reasons.has(reason)).map(reason => <p key={reason}>{reason}</p>)}
    {[...reasons].map(([reason, paths]) => <details key={reason}>
      <summary>{reason}（{paths.length}）</summary>
      {paths.map(path => <small key={path}>{path}</small>)}
    </details>)}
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
    {links.map(({ kind, target, excerpt }, i) =>
      <button key={i} className={multiple ? 'reference-hit' : 'reference-row'}
        title={[path, name, kind, excerpt, target].filter(Boolean).join('\n')}
        disabled={!target || disabled} onClick={() => open(target)}>
        {multiple ? <><small>{i + 1}</small><span>{excerpt || kind}</span>
          {excerpt && kind !== '正文' && kind !== '线索' && <small>{kind}</small>}</> : heading}
        <ArrowUpRight />
      </button>)}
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
    {[...groups].map(([id, matches]) => {
      const excerpts = new Map(file.documents.get(id)?.flatMap(hint =>
        'excerpt' in hint ? [[hint.block_id, excerptText(hint)] as const] : []))
      const links = matches.map(note => ({
        target: note.blockID || note.rootID, kind: note.type === 'title-image' ? '题头图' : '正文', excerpt: excerpts.get(note.blockID),
      }))
      return <Targets key={id} context={context} owner={matches[0]} links={links} />
    })}
    {values.map(value => {
      const db = context.databases.get(value.avID)
      const field = db?.values.find(cell => cell.id.endsWith('/' + value.valueID))?.field
      const detail = (field ? '字段 · ' + field : '单元格') + (values.length > 1 ? ' · ' + value.valueID.slice(-7) : '')
      return <Fragment key={value.avID + '/' + value.valueID}>
        <DatabaseRow name={db?.name || value.avID} detail={detail} title={value.avID + '\n' + value.valueID} />
        {!value.owners.length && <p>暂无已知嵌入位置</p>}
        {value.owners.map(owner => {
          const blocks = db?.embeddings.filter(x => x.root_id === owner.rootID && x.box === owner.notebook)
          const links = blocks?.length ? blocks.map(block => ({ target: block.block_id, kind: '嵌入位置' }))
            : [{ target: owner.rootID, kind: '嵌入文档' }]
          return <Targets key={owner.rootID} context={context} owner={owner} links={links} />
        })}
      </Fragment>
    })}
    {values.some(value => value.owners.length) && <p>嵌入位置不重复计数，视图可能隐藏该字段。</p>}
  </>
}
