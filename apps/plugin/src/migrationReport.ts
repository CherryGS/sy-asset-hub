import { t } from './migrationReportMessages'
import { batchPath, fields, legacyPlacement, hostRoot, location, number, operations, timestamp, verdicts,
  type Manifest, type Snapshot, type Operation, type Verdict } from './migrationEvidence'
import { safeName } from './migrationRules'

const phasesList = ['copies', 'before-relink', 'relink-response', 'before-backup', 'backup-result',
  'before-folder', 'folder-result', 'end'] as const
const statuses = ['done', 'failed', 'stopped'] as const
const folders = ['moved', 'kept', 'restored', 'unknown'] as const
type FolderStatus = typeof folders[number] | 'planned' | 'conflict'
type Check = { time: number; result: Verdict }

function code<T extends string>(allowed: readonly T[], key: unknown) {
  return allowed.find(value => value === key)
}
const folderLabel = (status: FolderStatus) => t(status === 'unknown' ? 'pending' : status)
const statusLabel = (status: typeof statuses[number]) => t(status === 'failed' ? 'failedStatus' : status)
const time = (value: unknown) => timestamp(value) ? new Date(value).toISOString().replace('T', ' ').slice(0, -1) : t('unknownTime')
const bytes = (value?: number) => value == null ? t('unknownSize') : value + ' B'
const version = (value: unknown) => typeof value === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value) ? value : t('unknown')
// Keep filenames inside a single code span even in readers that render raw HTML.
// Expose bidi controls and line separators instead of letting them rearrange the report.
function literal(text: string) {
  return '`' + text.replace(/[`\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, c => '\\u{' + c.codePointAt(0)!.toString(16) + '}') + '`'
}

export function renderReport(manifest: Manifest, snapshot: Snapshot, rebuilt: boolean, generated = Date.now()) {
  const { mappings, environment: env } = manifest
  const root = hostRoot(manifest.workspace)
  const absolute = (path: string) => literal(root + path)
  const warnings = new Set(snapshot.warnings)
  const rows = new Map(mappings.map((item, i) => [item.path, {
    ...item, id: i + 1, status: undefined as typeof statuses[number] | undefined, conflict: false,
    checks: new Map<Operation, Check>(), legacy: false, pending: false, rewrites: false, backed: false,
  }]))
  const directories = new Map<string, { backup: string; status: FolderStatus }>()
  const timeline: string[] = []
  let last = t('manifest')
  let latest = manifest.time
  let end = false
  let stopped = false
  let history = ''
  let relink = false
  let response = false
  let cleanup = ''
  let previous = 0
  const phases = new Set<string>()
  let gaps = warnings.size > 0
  function gap(message: string) {
    gaps = true
    warnings.add(message)
  }
  const issue = () => gap(t('badRecord'))
  function directory(item: unknown, planned: boolean) {
    if (!fields(item)) return issue()
    const { source, backup, warning } = item
    if (typeof source !== 'string' || !source.startsWith('/data/assets/') || !source.slice(1).split('/').every(safeName)
      || typeof backup !== 'string' || !backup.startsWith(batchPath(manifest) + '/empty-folders/')
      || !/^\d{8}$/.test(backup.slice((batchPath(manifest) + '/empty-folders/').length))) return issue()
    const status = planned ? 'planned' : code(folders, item.status)
    if (!status) return issue()
    const prior = directories.get(source)
    if (prior && (prior.backup !== backup || (prior.status !== 'planned' && prior.status !== status))) {
      prior.status = 'conflict'
      gap(t('folderConflict'))
    } else directories.set(source, { backup, status })
    if (warning || item.status === 'unknown' || item.status === 'restored') warnings.add(t('folderCheck'))
    return absolute(source) + (planned ? '' : ' ' + folderLabel(status))
  }

  for (const { file, data } of snapshot.events) {
    const seq = Number(file.slice(-13, -5))
    if (seq !== previous + 1) gap(t('sequence'))
    previous = seq
    const phase = fields(data) && code(phasesList, data.phase)
    if (!phase || !fields(data)) {
      const missing = rebuilt ? t('truncated') : t('unconfirmed')
      timeline.push('- ' + literal(file) + ' · ' + (data === undefined ? missing : t('unknownEvent')))
      gap(t('missingEvents'))
      end = false
      continue
    }
    if (end || (phases.has(phase) && ['copies', 'before-relink', 'relink-response', 'end'].includes(phase))) {
      gap(t('order'))
    }
    phases.add(phase)
    if (!timestamp(data.time) || (latest !== undefined && data.time < latest)) gap(t('timeOrder'))
    latest = timestamp(data.time) ? data.time : undefined
    if (data.historyPath) {
      const path = typeof data.historyPath === 'string' ? hostRoot(data.historyPath) : ''
      const relative = path.startsWith(root + '/') ? path.slice(root.length + 1) : path
      if (/^history\/[a-zA-Z0-9_-]{1,128}$/.test(relative)) {
        if (history && history !== relative) gap(t('historyConflict'))
        history = relative
      } else issue()
    }
    const details: string[] = []
    const seen = new Set<string>()
    let valid = true
    function collect(checks: Map<Operation, Check>, recorded: unknown) {
      if (recorded !== undefined && !fields(recorded)) valid = false
      if (fields(recorded)) {
        for (const [key, check] of Object.entries(recorded)) {
          const op = code(operations, key)
          const result = fields(check) && code(verdicts, check.result)
          if (!op || !result || !fields(check) || !timestamp(check.time)) {
            issue()
            continue
          }
          const prior = checks.get(op)
          if (prior && (prior.time !== check.time || prior.result !== result)) gap(t('checkConflict'))
          checks.set(op, { time: check.time, result })
        }
      }
    }
    function outcome(item: unknown, planned: boolean) {
      const path = planned ? item : fields(item) ? item.path : undefined
      const row = typeof path === 'string' && rows.get(path)
      if (!row || seen.has(row.path)) {
        valid = false
        return
      }
      seen.add(row.path)
      if (planned) {
        if (phase === 'before-backup') {
          if (row.pending || row.backed || !response || !row.rewrites) gap(t('backupOrder'))
          row.pending = true
        } else {
          if (!phases.has('copies')) gap(t('noCopies'))
          row.rewrites = true
        }
        details.push(t('file', { id: row.id }))
        return
      }
      const status = fields(item) && code(statuses, item.status)
      if (!fields(item) || !status) {
        valid = false
        return
      }
      if ((row.status && row.status !== 'stopped' && row.status !== status)
        || (status === 'done' && phase !== 'backup-result' && phase !== 'end')) {
        row.conflict = true
        gap(t('fileConflict'))
      }
      row.status = status
      if (phase === 'backup-result') {
        if (!row.pending) gap(t('noBackupPlan'))
        row.backed = true
        row.pending = false
        details.push(t('file', { id: row.id }) + ' ' + statusLabel(status))
      } else if (phase === 'copies' && legacyPlacement(item)) {
        row.legacy = true
      }
      collect(row.checks, item.checks)
    }
    if (phase === 'before-relink' || phase === 'before-backup') {
      if (phase === 'before-relink') relink = true
      if (Array.isArray(data.checks)) {
        for (const entry of data.checks) {
          const row = fields(entry) && typeof entry.path === 'string' && rows.get(entry.path)
          if (row && fields(entry)) collect(row.checks, entry.checks)
          else valid = false
        }
      }
      for (const path of Array.isArray(data.paths) ? data.paths : [data.path]) outcome(path, true)
      if (!seen.size) valid = false
    } else if (phase === 'before-folder' || phase === 'folder-result') {
      const planned = phase === 'before-folder'
      for (const entry of Array.isArray(data.folders) ? data.folders : [planned ? data : data.folder]) {
        const line = directory(entry, planned)
        if (typeof line === 'string') details.push(line)
        else valid = false
      }
      if (!details.length || data.warning) warnings.add(t('folderWarning'))
    } else if (phase === 'backup-result') {
      for (const item of Array.isArray(data.results) ? data.results : [data.result]) outcome(item, false)
      if (!seen.size) valid = false
    } else {
      if (phase === 'relink-response') {
        response = true
        if (!relink) gap(t('noRewritePlan'))
      }
      if (Array.isArray(data.rows)) for (const item of data.rows) outcome(item, false)
      if (seen.size !== rows.size) valid = false
      details.push(t('items', { count: seen.size }))
      if (phase === 'end') {
        stopped = data.stopRequested === true
        if (data.issue && !stopped) warnings.add(t('error'))
        if (fields(data.cleanup) && Array.isArray(data.cleanup.folders) && number(data.cleanup.total)) {
          for (const item of data.cleanup.folders) directory(item, false)
          cleanup = t('cleanup', { total: data.cleanup.total, count: data.cleanup.folders.length })
          if (data.cleanup.warning || data.cleanup.total !== data.cleanup.folders.length) warnings.add(t('cleanupWarning'))
        } else if (data.cleanup) issue()
      }
    }
    if (!valid) issue()
    end = phase === 'end' && valid
    const line = time(data.time) + ' · ' + literal(file) + ' · ' + t(phase) + ' ' + literal(phase)
    if (valid) last = line
    timeline.push('- ' + line + (valid ? '' : t('partial')) + ' · ' + details.join(t('separator')))
  }

  if (!end) warnings.add(t('noEnd'))
  if (relink && !response) warnings.add(t('noResponse'))
  if (!manifest.time || manifest.bytes == null || mappings.some(row => row.count == null)) issue()
  if (!env.plugin) warnings.add(t('old'))
  if (manifest.daily) warnings.add(t('daily'))
  const files = [...rows.values()]
  const done = files.filter(row => row.status === 'done' && !row.conflict)
  const failed = files.filter(row => row.status === 'failed' && !row.conflict)
  if (files.some(row => row.pending)) gap(t('noBackup'))
  if (done.some(row => !row.rewrites || !row.backed || !response || !phases.has('copies'))) {
    gap(t('noProof'))
  }
  if ([...directories.values()].some(row => row.status === 'planned')) gap(t('noFolder'))
  const complete = end && !gaps
  if (rebuilt && !complete) warnings.add(t('snapshot'))
  const total = done.reduce((sum, row) => sum + (row.size ?? NaN), 0)
  const duration = latest !== undefined && manifest.time !== undefined && latest >= manifest.time && timeline.length
    ? t('duration', { n: ((latest - manifest.time) / 1000).toFixed(3) }) : t('unknown')
  const scope = t(code(['single', 'root', 'recursive'], env.scope) ?? 'unknown')
  const mode = t(code(['local', 'api'], env.read) ?? 'unknown')
  const lines = [
    '# ' + t('title'), '',
    t('summary', { done: done.length, total: files.length, size: bytes(number(total) ? total : undefined),
      planned: bytes(manifest.bytes), failed: failed.length, remaining: files.length - done.length - failed.length }),
    '', t('basis', { origin: t(rebuilt ? 'rebuilt' : 'automatic'), time: time(generated) }),
    t('privacy'), '',
    '- ' + t('batch', { id: literal(manifest.id), workspace: literal(root) }),
    '- ' + t('folder', { path: literal(location(manifest)) }),
    '- ' + t('history', { path: history ? absolute('/' + history) : t('unknown') }),
    '- ' + t('times', { start: time(manifest.time), end: time(latest), duration }),
    '- ' + t('environment', { plugin: version(env.plugin), kernel: version(env.kernel), mode, scope,
      cleanup: t(typeof env.cleanup === 'boolean' ? env.cleanup ? 'enabled' : 'disabled' : 'unknown') }),
    '- ' + t('last', { event: last }) + (stopped ? ' · ' + t('stop') : ''),
    '', '## ' + t('timeline'), '', '- ' + time(manifest.time) + ' · `manifest.json` · ' + t('saved'),
    ...timeline, '', '## ' + t('files'), '', t('coverage'), '',
  ]
  for (const row of files) {
    const status = row.conflict ? t('resultConflict') : row.status ? statusLabel(row.status) : t('pending')
    lines.push('### ' + t('file', { id: row.id }) + ' · ' + status, '',
      '- ' + bytes(row.size) + ' · ' + t('count', { count: row.count ?? t('unknown') }),
      '- ' + t('original', { path: absolute(row.source) }), '- ' + t('target', { path: absolute(row.target) }),
      '- ' + t('stagePath', { path: absolute(row.stage) }), '- ' + t('backupPath', { path: absolute(row.backup) }))
    if (row.pending) lines.push('- ' + t('verifyBackup'))
    if (!row.checks.size && !row.legacy) lines.push('- ' + t('noChecks'))
    if (row.legacy && !row.checks.has('place')) lines.push('- ' + t('legacy'))
    for (const [op, check] of row.checks) lines.push('- ' + time(check.time) + ' ' + t(op) + ' · ' + t(check.result))
    lines.push('')
  }
  if (directories.size || cleanup) {
    lines.push('## ' + t('folders'), '', cleanup, '')
    for (const [source, row] of directories) lines.push('- ' + absolute(source) + ' → ' + absolute(row.backup) + ' · ' + folderLabel(row.status))
    lines.push('')
  }
  lines.push('## ' + t('notes'), '', ...[...warnings].map(text => '- ' + text),
    '- ' + t('caution'), '- ' + t('recovery'), '')
  return { text: lines.join('\n'), complete }
}
