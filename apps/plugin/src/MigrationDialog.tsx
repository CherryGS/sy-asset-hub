import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { CopyField } from './CopyField'
import { Elapsed, ProgressPanel } from './Lookup'
import { bytes } from './format'
import { defaults, eligible, selection } from './migrationRules'
import { folderGroupSize, groupSize, type Report, type Review } from './migration'
import { location, type Batch } from './migrationEvidence'
import type { Migration, Records, UsageService } from './usage'

const nested = ({ path }: { path: string }) => path.split('/').length > 2

function Backup({ review }: { review: Review }) {
  return <div className="backup">
    <strong>原件和恢复清单仅在本地备份，占用额外空间，不参与思源内置同步。</strong>
    <p>备份保存在运行思源内核的设备上。新路径、引用改动和原路径移除会随工作空间同步。</p>
    <code>{review.workspace.replaceAll('\\', '/').replace(/\/$/, '') + review.backup}/</code>
  </div>
}

function Choose({ review, usage }: { review: Review; usage: UsageService }) {
  const [selected, select] = useState(() => defaults(review.rows))
  const [expanded, expand] = useState(false)
  const [cleanup, setCleanup] = useState(true)
  const single = typeof review.scope === 'object'
  const available = review.rows.filter(eligible)
  const skipped = review.rows.length - available.length
  const rows = single || expanded ? review.rows : available
  const { files, size } = selection(review.rows, selected)
  const canClean = files.some(nested)
  function change(path: string, checked: boolean) {
    const next = new Set(selected)
    if (checked) next.add(path)
    else next.delete(path)
    select(next)
  }
  return <>
    <div className="migration-notice">
      {review.scope === 'root' ? '仅检查 data/assets 根目录，不受列表筛选影响。'
        : review.scope === 'recursive' ? '检查 data/assets 及所有子文件夹（含手动整理的目录），不受列表筛选影响。'
        : review.placed ? <><bdi>{review.scope.path}</bdi> 已在目标目录，无需迁移。</> : '仅检查此文件。'}
      {(!single || !review.placed) && '按思源 ID 年月归档，保留文件名。'}
      {available.length > 0 && <>
        <p>核对普通笔记本（含已关闭）的正文、题头图和数据库。{review.excluded.length > 0 && '未检查的加密笔记本：' + review.excluded.join('、')}</p>
        <p>加密笔记、外部软件或附件内部可能仍使用旧路径。迁移后这些链接可能失效，零引用文件请逐项确认。</p>
      </>}
    </div>
    {!single && <div className="migration-actions">
      <strong>可迁移 {available.length} 项 · 已在目标目录 {review.placed} 项</strong>
      {skipped > 0 && <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {expanded ? '收起' : '查看'}跳过的 {skipped} 项
      </button>}
      {available.length > 0 && <>
        <button onClick={() => select(defaults(review.rows))}>只选有引用的文件</button>
        <button onClick={() => select(new Set())}>清空选择</button>
      </>}
    </div>}
    {!single && !available.length && <p>当前范围内没有可迁移的文件。</p>}
    {rows.length > 0 && <div className="migration-list">
      {rows.map(row => <label key={row.path}>
        <input type="checkbox" disabled={!eligible(row)} checked={eligible(row) && selected.has(row.path)}
          onChange={e => change(row.path, e.target.checked)} />
        <div><bdi>{row.path}</bdi>{row.target && <small>→ {row.target}</small>}
          {row.reason && <small>跳过 · {row.target ? row.reason.replace(' /data/' + row.target, '') : row.reason}</small>}</div>
        <small>{row.count != null ? row.count + ' 处引用' : '—'}</small>
      </label>)}
    </div>}
    {!available.length ? <div className="migration-actions">
      <button onClick={usage.closeMigration}>关闭</button>
    </div> : <>
      {available.some(nested) && <label className="migration-cleanup">
        <input type="checkbox" checked={cleanup} disabled={!canClean} onChange={event => setCleanup(event.target.checked)} />
        清理空目录
        <small>将本次迁移后变空的文件夹（含手动整理的目录）移入本地备份。</small>
      </label>}
      <Backup review={review} />
      <p>请先保存文档，迁移期间避免编辑和同步。中断可能留下副本或部分改写，无法自动回滚。</p>
      <div className="migration-actions">
        <strong title={size + ' B'}>已选 {files.length} 项 · 额外约 {bytes(size)}，另需清单及历史空间</strong>
        <button onClick={usage.closeMigration}>取消</button>
        <button className="confirm" disabled={!files.length} onClick={() => void usage.migrate(review, selected, canClean && cleanup)}>确认迁移</button>
      </div>
    </>}
  </>
}

function Results({ review, report }: { review: Review; report: Report }) {
  const { cleanup } = report
  const done = report.rows.filter(row => row.status === 'done').length
  const targets = new Map(review.rows.map(row => [row.path, row.target]))
  return <>
    <strong>已迁移 {done} / {report.rows.length} 项</strong>
    {cleanup && <div>
      已清理空目录 {cleanup.folders.filter(folder => folder.status === 'moved').length} 个
      {' · '}保留非空目录 {cleanup.folders.filter(folder => folder.status === 'kept').length} 个
      {cleanup.total > cleanup.folders.length && ' · 未检查 ' + (cleanup.total - cleanup.folders.length) + ' 个'}
      {cleanup.warning && <p role="alert">已停止清理 · {cleanup.warning}。请逐项核对原路径和备份路径。</p>}
    </div>}
    {report.issue && <p role="alert">{report.issue}</p>}
    {done < report.rows.length && <p>未完成的操作可能留下暂存文件、目标副本或部分改写。请对照恢复清单和实际文件检查。</p>}
    <div className="migration-list">
      {cleanup?.folders.filter(folder => folder.warning).map(folder => <div key={folder.source}>
        <div><strong role="alert">{folder.warning}</strong>
          <code>{folder.source}</code><code>{folder.backup}</code>
        </div>
      </div>)}
      {report.rows.map(row => <div key={row.path}>
        <div><bdi>{row.path}</bdi><small>→ {targets.get(row.path)}</small>
          {row.status !== 'done' && <small>暂存路径 {review.backup}/stage/{row.path.split('/').at(-1)}</small>}
          <small>{row.status === 'done' ? '' : row.status === 'stopped' ? '停止 · ' : '未完成 · '}{row.reason}</small>
        </div>
      </div>)}
    </div>
    {report.publication ? <Backup review={review} /> : <p>未能确认恢复清单，未生成报告。</p>}
    {report.historyPath && <p>思源历史记录 {report.historyPath}</p>}
  </>
}

type Panel = { state: Records; usage: UsageService }

function Paths({ state, usage, batch, available }: Panel & { batch: Batch; available: boolean }) {
  const folder = location(batch)
  const path = folder + '/report.md'
  return <>
    <code>{available ? path : folder}</code>
    <div className="migration-actions">
      {available ? <>
        <button onClick={() => void usage.reportAction(state, batch, 'read')}>查看报告</button>
        <CopyField value={path} label="报告路径" caption="复制报告路径" />
      </> : <button onClick={() => void usage.reportAction(state, batch, 'rebuild')}>重建报告</button>}
      {state.desktop ? <button onClick={() => void usage.reportAction(state, batch, 'folder')}>打开备份目录</button>
        : <CopyField value={folder} label="目录路径" caption="复制目录路径" />}
    </div>
  </>
}

function Reports({ state, usage }: Panel) {
  if (state.busy) return <p role="status">{state.busy}</p>
  if (state.viewer) {
    const { batch, text } = state.viewer
    return <>
      <div className="migration-actions">
        <strong>迁移报告 · 纯文本</strong>
        <CopyField value={location(batch) + '/report.md'} label="报告路径" caption="复制报告路径" />
        <button onClick={() => void usage.reportAction(state, batch, 'back')}>返回</button>
      </div>
      <code>{location(batch) + '/report.md'}</code>
      <pre tabIndex={0}>{text}</pre>
    </>
  }
  if (state.confirm) {
    const { batch } = state.confirm
    return <>
      <strong>迁移记录不完整</strong>
      <code>{location(batch)}</code>
      <p>请确认所有设备上此批次的迁移都已停止。重建只保存当前快照，后续进展不会更新到报告。</p>
      <div className="migration-actions">
        <button onClick={() => void usage.reportAction(state, batch, 'back')}>返回</button>
        <button className="confirm" onClick={() => void usage.reportAction(state, batch, 'confirm')}>确认重建</button>
      </div>
    </>
  }
  const hint = <small>报告含真实文件名和路径，分享前请检查。{!state.desktop && '路径位于内核设备，远程客户端可能无法直接访问。'}</small>
  if (state.phase === 'report') {
    const { review, report } = state
    const batch = { workspace: review.workspace, id: review.backup.split('/').at(-1)! }
    return <>
      <Results review={review} report={report} />
      {report.publication?.available && <>
        {hint}
        <Paths batch={batch} state={state} usage={usage} available />
      </>}
      {report.publication?.warning && <p role="alert">{report.publication.warning} 请在插件设置的「迁移历史」中核对。</p>}
      {state.warning && <p role="alert">{state.warning}</p>}
    </>
  }
  const { entries, skipped } = state.history
  return <>
    {state.warning && <p role="alert">{state.warning}</p>}
    {skipped > 0 && <p role="alert">已跳过 {skipped} 个无法确认的条目。</p>}
    {!entries.length ? <p>{skipped ? '没有可用的迁移记录。' : '暂无迁移记录。'}</p> : <>
      {hint}
      <div className="migration-history">
        {entries.map(entry => <section key={entry.id}>
          <strong>{entry.time == null ? '时间未知' : new Date(entry.time).toLocaleString()} · 计划 {entry.count} 项
            {' · '}{entry.bytes == null ? '大小未知' : bytes(entry.bytes)} · {entry.available ? '已有报告' : '无报告'}</strong>
          <Paths batch={entry} available={entry.available} state={state} usage={usage} />
        </section>)}
      </div>
    </>}
  </>
}

export function MigrationDialog({ state, usage }: { state: Migration; usage: UsageService }) {
  const panel = useRef<HTMLDivElement>(null)
  const running = state.phase === 'running'
  const records = state.phase === 'history' || state.phase === 'report' ? state : undefined
  const locked = running || records?.publishing
  const title = state.phase === 'history' ? '迁移历史' : '迁移旧附件'
  useLayoutEffect(() => { panel.current?.focus() }, [state.phase, records?.viewer, records?.confirm])
  return <div className="migration-layer">
    <div className="popup migration" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={event => {
        if (!locked && event.key === 'Escape') usage.closeMigration()
      }}>
      <header>{title}{!locked && <button aria-label="关闭迁移" onClick={usage.closeMigration}><X /></button>}</header>
      {state.phase === 'review' && <Choose review={state.review} usage={usage} />}
      {state.phase === 'error' && <p role="alert">{state.message}</p>}
      {records && <Reports usage={usage} state={records} />}
      {(running || state.phase === 'preview') && <ProgressPanel active>
        <span>{running && state.stopping ? '正在停止，等待已提交的操作返回…' : state.message}</span>
        <Elapsed started={state.started} />
        <button disabled={running && state.stopping} onClick={usage.closeMigration}>
          {running ? '停止迁移' : '取消预览'}
        </button>
      </ProgressPanel>}
      {running && <><p>请勿编辑或同步。每组最多处理 {groupSize} 个文件或 {folderGroupSize} 个同层目录，引用由思源一次性改写。停止后会等待已提交的操作完成并检查目录是否需要恢复，无法撤销已提交的更改。</p><Backup review={state.review} /></>}
      {(state.phase === 'report' || state.phase === 'error') && <div className="migration-actions">
        <button onClick={usage.closeMigration}>关闭</button>
      </div>}
    </div>
  </div>
}
