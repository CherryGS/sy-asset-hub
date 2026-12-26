import { t } from './migrationDialogMessages'
import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { CopyField } from './CopyField'
import { Elapsed, ProgressPanel } from './Lookup'
import { locale } from './i18n'
import { bytes } from './format'
import { defaults, eligible, selection } from './migrationRules'
import { folderGroupSize, groupSize, type Report, type Review } from './migration'
import { location, type Batch } from './migrationEvidence'
import type { Migration, Records, UsageService } from './usage'

const nested = ({ path }: { path: string }) => path.split('/').length > 2

function Backup({ review }: { review: Review }) {
  return <div className="backup">
    <strong>{t('local')}</strong>
    <p>{t('sync')}</p>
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
      {review.scope === 'root' ? t('root')
        : review.scope === 'recursive' ? t('recursive')
        : review.placed ? <><bdi>{review.scope.path}</bdi> {t('placed')}</> : t('single')}
      {(!single || !review.placed) && <> {t('organize')}</>}
      {available.length > 0 && <>
        <p>{t('checked')}{review.excluded.length > 0 && <> {t('excluded', { names: review.excluded.join(t('separator')) })}</>}</p>
        <p>{t('risk')}</p>
      </>}
    </div>
    {!single && <div className="migration-actions">
      <strong>{t('available', { count: available.length, placed: review.placed })}</strong>
      {skipped > 0 && <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {t(expanded ? 'hide' : 'show', { count: skipped })}
      </button>}
      {available.length > 0 && <>
        <button onClick={() => select(defaults(review.rows))}>{t('only')}</button>
        <button onClick={() => select(new Set())}>{t('clear')}</button>
      </>}
    </div>}
    {!single && !available.length && <p>{t('empty')}</p>}
    {rows.length > 0 && <div className="migration-list">
      {rows.map(row => <label key={row.path}>
        <input type="checkbox" disabled={!eligible(row)} checked={eligible(row) && selected.has(row.path)}
          onChange={e => change(row.path, e.target.checked)} />
        <div><bdi>{row.path}</bdi>{row.target && <small>→ {row.target}</small>}
          {row.reason && <small>{t('skipped', { reason: row.reason })}</small>}</div>
        <small>{row.count != null ? t('refs', { count: row.count }) : '—'}</small>
      </label>)}
    </div>}
    {!available.length ? <div className="migration-actions">
      <button onClick={usage.closeMigration}>{t('close')}</button>
    </div> : <>
      {available.some(nested) && <label className="migration-cleanup">
        <input type="checkbox" checked={cleanup} disabled={!canClean} onChange={event => setCleanup(event.target.checked)} />
        {t('cleanup')}
        <small>{t('cleanupHelp')}</small>
      </label>}
      <Backup review={review} />
      <p>{t('save')}</p>
      <div className="migration-actions">
        <strong title={size + ' B'}>{t('selected', { count: files.length, size: bytes(size) })}</strong>
        <button onClick={usage.closeMigration}>{t('cancel')}</button>
        <button className="confirm" disabled={!files.length} onClick={() => void usage.migrate(review, selected, canClean && cleanup)}>{t('confirm')}</button>
      </div>
    </>}
  </>
}

function Results({ review, report }: { review: Review; report: Report }) {
  const { cleanup } = report
  const done = report.rows.filter(row => row.status === 'done').length
  const targets = new Map(review.rows.map(row => [row.path, row.target]))
  return <>
    <strong>{t('migrated', { done, total: report.rows.length })}</strong>
    {cleanup && <div>
      {t('cleaned', {
        moved: cleanup.folders.filter(folder => folder.status === 'moved').length,
        kept: cleanup.folders.filter(folder => folder.status === 'kept').length,
      })}
      {cleanup.total > cleanup.folders.length && ' · ' + t('unchecked', { count: cleanup.total - cleanup.folders.length })}
      {cleanup.warning && <p role="alert">{t('cleanupStopped', { warning: cleanup.warning })}</p>}
    </div>}
    {report.issue && <p role="alert">{report.issue}</p>}
    {done < report.rows.length && <p>{t('unfinished')}</p>}
    <div className="migration-list">
      {cleanup?.folders.filter(folder => folder.warning).map(folder => <div key={folder.source}>
        <div><strong role="alert">{folder.warning}</strong>
          <code>{folder.source}</code><code>{folder.backup}</code>
        </div>
      </div>)}
      {report.rows.map(row => <div key={row.path}>
        <div><bdi>{row.path}</bdi><small>→ {targets.get(row.path)}</small>
          {row.status !== 'done' && <small>{t('stage', { path: review.backup + '/stage/' + row.path.split('/').at(-1) })}</small>}
          <small>{row.status === 'done' ? '' : row.status === 'stopped' ? t('stopped') : t('failed')}{row.reason}</small>
        </div>
      </div>)}
    </div>
    {report.publication ? <Backup review={review} /> : <p>{t('noManifest')}</p>}
    {report.historyPath && <p>{t('historyPath', { path: report.historyPath })}</p>}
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
        <button onClick={() => void usage.reportAction(state, batch, 'read')}>{t('viewReport')}</button>
        <CopyField value={path} label={t('reportPath')} caption={t('copyReport')} />
      </> : <button onClick={() => void usage.reportAction(state, batch, 'rebuild')}>{t('rebuild')}</button>}
      {state.desktop ? <button onClick={() => void usage.reportAction(state, batch, 'folder')}>{t('open')}</button>
        : <CopyField value={folder} label={t('folderPath')} caption={t('copyFolder')} />}
    </div>
  </>
}

function Reports({ state, usage }: Panel) {
  if (state.busy) return <p role="status">{state.busy}</p>
  if (state.viewer) {
    const { batch, text } = state.viewer
    return <>
      <div className="migration-actions">
        <strong>{t('text')}</strong>
        <CopyField value={location(batch) + '/report.md'} label={t('reportPath')} caption={t('copyReport')} />
        <button onClick={() => void usage.reportAction(state, batch, 'back')}>{t('back')}</button>
      </div>
      <code>{location(batch) + '/report.md'}</code>
      <pre tabIndex={0}>{text}</pre>
    </>
  }
  if (state.confirm) {
    const { batch } = state.confirm
    return <>
      <strong>{t('incomplete')}</strong>
      <code>{location(batch)}</code>
      <p>{t('confirmHelp')}</p>
      <div className="migration-actions">
        <button onClick={() => void usage.reportAction(state, batch, 'back')}>{t('back')}</button>
        <button className="confirm" onClick={() => void usage.reportAction(state, batch, 'confirm')}>{t('confirmRebuild')}</button>
      </div>
    </>
  }
  const hint = <small>{t('privacy')}{!state.desktop && <> {t('remote')}</>}</small>
  if (state.phase === 'report') {
    const { review, report } = state
    const batch = { workspace: review.workspace, id: review.backup.split('/').at(-1)! }
    return <>
      <Results review={review} report={report} />
      {report.publication?.available && <>
        {hint}
        <Paths batch={batch} state={state} usage={usage} available />
      </>}
      {report.publication?.warning && <p role="alert">{report.publication.warning} {t('verify')}</p>}
      {state.warning && <p role="alert">{state.warning}</p>}
    </>
  }
  const { entries, skipped } = state.history
  return <>
    {state.warning && <p role="alert">{state.warning}</p>}
    {skipped > 0 && <p role="alert">{t('ignored', { count: skipped })}</p>}
    {!entries.length ? <p>{skipped ? t('unavailable') : t('none')}</p> : <>
      {hint}
      <div className="migration-history">
        {entries.map(entry => <section key={entry.id}>
          <strong>{entry.time == null ? t('unknownTime') : new Date(entry.time).toLocaleString(locale())} · {t('planned', { count: entry.count })}
            {' · '}{entry.bytes == null ? t('unknownSize') : bytes(entry.bytes)} · {entry.available ? t('availableReport') : t('missingReport')}</strong>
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
  const title = state.phase === 'history' ? t('history') : t('title')
  useLayoutEffect(() => { panel.current?.focus() }, [state.phase, records?.viewer, records?.confirm])
  return <div className="migration-layer">
    <div className="popup migration" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={event => {
        if (!locked && event.key === 'Escape') usage.closeMigration()
      }}>
      <header>{title}{!locked && <button aria-label={t('closeMigration')} onClick={usage.closeMigration}><X /></button>}</header>
      {state.phase === 'review' && <Choose review={state.review} usage={usage} />}
      {state.phase === 'error' && <p role="alert">{state.message}</p>}
      {records && <Reports usage={usage} state={records} />}
      {(running || state.phase === 'preview') && <ProgressPanel active>
        <span>{running && state.stopping ? t('stopping') : state.message}</span>
        <Elapsed started={state.started} />
        <button disabled={running && state.stopping} onClick={usage.closeMigration}>
          {running ? t('stop') : t('cancelPreview')}
        </button>
      </ProgressPanel>}
      {running && <><p>{t('running', { files: groupSize, folders: folderGroupSize })}</p><Backup review={state.review} /></>}
      {(state.phase === 'report' || state.phase === 'error') && <div className="migration-actions">
        <button onClick={usage.closeMigration}>{t('close')}</button>
      </div>}
    </div>
  </div>
}
