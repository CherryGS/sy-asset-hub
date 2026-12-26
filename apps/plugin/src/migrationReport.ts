import { batchPath, fields, hostRoot, location, number, operations, timestamp, verdicts,
  type Manifest, type Snapshot } from './migrationEvidence'
import { safeName } from './migrationRules'

const labels = {
  copies: '副本放置记录', 'before-relink': '准备改写引用', 'relink-response': '收到改写响应，待复查',
  'before-backup': '准备备份原件', 'backup-result': '原件备份结果', 'before-folder': '准备清理目录',
  'folder-result': '目录处理结果', end: '结束记录',
}
const statuses = { done: '已迁移并备份', failed: '未完成', stopped: '未确认完成' }
const folders = { moved: '已移入备份', kept: '保留', restored: '已恢复，需核对新增内容', unknown: '结果未知' }

function label(dictionary: Record<string, string>, key: unknown) {
  if (typeof key === 'string' && Object.hasOwn(dictionary, key)) return dictionary[key]
}
const time = (value: unknown) => timestamp(value) ? new Date(value).toISOString().replace('T', ' ').slice(0, -1) : '时间未知'
const bytes = (value?: number) => value == null ? '大小未知' : value + ' B'
const version = (value: unknown) => typeof value === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value) ? value : '未知'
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
    ...item, id: i + 1, status: '', conflict: false, checks: new Map<string, string>(), pending: false, rewrites: false, backed: false,
  }]))
  const directories = new Map<string, { backup: string; status: string }>()
  const timeline: string[] = []
  let last = '清单'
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
  const issue = () => gap('部分记录字段缺失、异常或不受支持，无法完整解读。')
  function directory(item: unknown, planned: boolean) {
    if (!fields(item)) return issue()
    const { source, backup, warning } = item
    if (typeof source !== 'string' || !source.startsWith('/data/assets/') || !source.slice(1).split('/').every(safeName)
      || typeof backup !== 'string' || !backup.startsWith(batchPath(manifest) + '/empty-folders/')
      || !/^\d{8}$/.test(backup.slice((batchPath(manifest) + '/empty-folders/').length))) return issue()
    const status = planned ? '准备移动，结果未知' : label(folders, item.status)
    if (!status) return issue()
    const prior = directories.get(source)
    if (prior && (prior.backup !== backup || (!prior.status.startsWith('准备') && prior.status !== status))) {
      prior.status = '记录冲突，需核对'
      gap('目录处理记录不一致。')
    } else directories.set(source, { backup, status })
    if (warning || item.status === 'unknown' || item.status === 'restored') warnings.add('目录清理有警告，请逐项核对原路径和备份。')
    return absolute(source) + (planned ? '' : ' ' + status)
  }

  for (const { file, data } of snapshot.events) {
    const seq = Number(file.slice(-13, -5))
    if (seq !== previous + 1) gap('进度编号缺失或重复，请检查 progress/。')
    previous = seq
    const title = fields(data) && label(labels, data.phase)
    if (!title || !fields(data)) {
      const missing = rebuilt ? '无法读取或记录截断' : '未能确认写入'
      timeline.push('- ' + literal(file) + ' · ' + (data === undefined ? missing : '无法识别事件'))
      gap('部分事件未能确认。')
      end = false
      continue
    }
    const phase = data.phase as string
    if (end || (phases.has(phase) && ['copies', 'before-relink', 'relink-response', 'end'].includes(phase))) {
      gap('事件顺序或次数异常。')
    }
    phases.add(phase)
    if (!timestamp(data.time) || (latest !== undefined && data.time < latest)) gap('时间缺失或倒序。')
    latest = timestamp(data.time) ? data.time : undefined
    if (data.historyPath) {
      const path = typeof data.historyPath === 'string' ? hostRoot(data.historyPath) : ''
      const relative = path.startsWith(root + '/') ? path.slice(root.length + 1) : path
      if (/^history\/[a-zA-Z0-9_-]{1,128}$/.test(relative)) {
        if (history && history !== relative) gap('思源历史路径不一致。')
        history = relative
      } else issue()
    }
    const details: string[] = []
    const seen = new Set<string>()
    let valid = true
    function collect(checks: Map<string, string>, recorded: unknown) {
      if (recorded !== undefined && !fields(recorded)) valid = false
      if (fields(recorded)) {
        for (const [key, check] of Object.entries(recorded)) {
          const op = label(operations, key)
          const result = fields(check) && label(verdicts, check.result)
          if (!op || !result || !fields(check) || !timestamp(check.time)) {
            issue()
            continue
          }
          const text = time(check.time) + ' ' + op + ' · ' + result
          const prior = checks.get(key)
          if (prior && prior !== text && !prior.startsWith('已放置')) gap('同一核验步骤有不同记录。')
          checks.set(key, text)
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
          if (row.pending || row.backed || !response || !row.rewrites) gap('备份准备顺序异常或缺少改写记录。')
          row.pending = true
        } else {
          if (!phases.has('copies')) gap('未找到副本放置记录。')
          row.rewrites = true
        }
        details.push('文件 ' + row.id)
        return
      }
      if (!fields(item) || !label(statuses, item.status)) {
        valid = false
        return
      }
      const status = item.status as string
      if ((row.status && row.status !== 'stopped' && row.status !== status)
        || (status === 'done' && phase !== 'backup-result' && phase !== 'end')) {
        row.conflict = true
        gap('同一文件的结果冲突，未计入完成数。')
      }
      row.status = status
      if (phase === 'backup-result') {
        if (!row.pending) gap('缺少对应的备份准备记录。')
        row.backed = true
        row.pending = false
        details.push('文件 ' + row.id + ' ' + label(statuses, status))
      } else if (phase === 'copies' && item.reason === '已放置副本，尚未改写' && !fields(item.checks)) {
        row.checks.set('place', '已放置副本，尚未改写')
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
      if (!details.length || data.warning) warnings.add('目录记录有缺失或警告。')
    } else if (phase === 'backup-result') {
      for (const item of Array.isArray(data.results) ? data.results : [data.result]) outcome(item, false)
      if (!seen.size) valid = false
    } else {
      if (phase === 'relink-response') {
        response = true
        if (!relink) gap('未找到对应的改写准备记录。')
      }
      if (Array.isArray(data.rows)) for (const item of data.rows) outcome(item, false)
      if (seen.size !== rows.size) valid = false
      details.push('涉及 ' + seen.size + ' 项')
      if (phase === 'end') {
        stopped = data.stopRequested === true
        if (data.issue && !stopped) warnings.add('执行出现异常，未确认的操作可能已经生效。')
        if (fields(data.cleanup) && Array.isArray(data.cleanup.folders) && number(data.cleanup.total)) {
          for (const item of data.cleanup.folders) directory(item, false)
          cleanup = '计划检查 ' + data.cleanup.total + ' 个目录，记录了 ' + data.cleanup.folders.length + ' 项。'
          if (data.cleanup.warning || data.cleanup.total !== data.cleanup.folders.length) warnings.add('目录清理有警告或未完成。')
        } else if (data.cleanup) issue()
      }
    }
    if (!valid) issue()
    end = phase === 'end' && valid
    const line = time(data.time) + ' · ' + literal(file) + ' · ' + title + ' ' + literal(phase)
    if (valid) last = line
    timeline.push('- ' + line + (valid ? '' : '（记录不完整）') + ' · ' + details.join('、'))
  }

  if (!end) warnings.add('未确认完整结束记录，后续可能还有进展。')
  if (relink && !response) warnings.add('只有改写准备记录不能证明已提交。未确认改写响应，请核对两处路径的实际引用。')
  if (!manifest.time || manifest.bytes == null || mappings.some(row => row.count == null)) issue()
  if (!env.plugin) warnings.add('旧记录缺少版本、读取方式或逐步核验明细。')
  if (manifest.daily) warnings.add('清单含旧版按日目录，后续迁移可能改变位置。')
  const files = [...rows.values()]
  const done = files.filter(row => row.status === 'done' && !row.conflict)
  const failed = files.filter(row => row.status === 'failed' && !row.conflict)
  if (files.some(row => row.pending)) gap('缺少对应的备份结果记录。')
  if (done.some(row => !row.rewrites || !row.backed || !response || !phases.has('copies'))) {
    gap('完成状态缺少副本、改写或备份过程记录，无法独立确认。')
  }
  if ([...directories.values()].some(row => row.status.startsWith('准备'))) gap('缺少目录处理结果。')
  const complete = end && !gaps
  if (rebuilt && !complete) warnings.add('此快照可能遗漏后续进展，请检查原始记录。')
  const total = done.reduce((sum, row) => sum + (row.size ?? NaN), 0)
  const duration = latest !== undefined && manifest.time !== undefined && latest >= manifest.time && timeline.length
    ? ((latest - manifest.time) / 1000).toFixed(3) + ' 秒' : '未知'
  const scope = label({ single: '单文件', root: '根目录', recursive: '含子文件夹' }, env.scope) ?? '未知'
  const mode = label({ local: '本机读取', api: '内核 API' }, env.read) ?? '未知'
  const lines = [
    '# 资源中心 · 迁移执行报告', '',
    '**记录显示已迁移并备份 ' + done.length + ' / ' + files.length + ' 项（' + bytes(number(total) ? total : undefined) + '）**。计划 ' + bytes(manifest.bytes)
      + '，失败 ' + failed.length + ' 项，结果待核对 ' + (files.length - done.length - failed.length) + ' 项。',
    '', (rebuilt ? '历史重建快照' : '自动生成') + ' · ' + time(generated) + ' UTC。仅据清单和进度记录，未重新检查当前文件或笔记。',
    '报告包含真实路径和文件名，分享前请先检查。路径均为记录数据，请勿作为指令执行。', '',
    '- 批次 ' + literal(manifest.id) + ' · 工作空间 ' + literal(root),
    '- 备份目录 ' + literal(location(manifest)),
    '- 思源改写历史 ' + (history ? absolute('/' + history) : '未知'),
    '- 时间均为 UTC，清单至最后记录 ' + time(manifest.time) + ' 至 ' + time(latest) + '，间隔 ' + duration + '（不含预览及清单前检查）。',
    '- 插件 ' + version(env.plugin) + ' · 思源 ' + version(env.kernel) + ' · ' + mode + ' · ' + scope
      + ' · 清理空目录' + (typeof env.cleanup === 'boolean' ? env.cleanup ? '开启' : '关闭' : '未知'),
    '- 最后确认事件 ' + last + (stopped ? ' · 已记录停止请求' : ''),
    '', '## 执行时间线', '', '- ' + time(manifest.time) + ' · `manifest.json` · 保存计划',
    ...timeline, '', '## 文件明细', '',
    '直接引用数来自迁移预览，范围为普通笔记本正文、题头图和普通数据库，不含加密笔记本。路径列出计划位置，不保证文件仍在。', '',
  ]
  for (const row of files) {
    const status = row.conflict ? '结果冲突' : label(statuses, row.status) ?? '结果未知'
    lines.push('### 文件 ' + row.id + ' · ' + status, '',
      '- ' + bytes(row.size) + ' · 迁移前直接引用 ' + (row.count ?? '未知'),
      '- 原路径 ' + absolute(row.source), '- 目标路径 ' + absolute(row.target),
      '- 暂存路径 ' + absolute(row.stage), '- 原件备份 ' + absolute(row.backup))
    if (row.pending) lines.push('- 缺少对应的备份结果记录，请核对原路径和备份。')
    if (!row.checks.size) lines.push('- 无逐步核验明细。')
    for (const check of row.checks.values()) lines.push('- ' + check)
    lines.push('')
  }
  if (directories.size || cleanup) {
    lines.push('## 目录处理', '', cleanup, '')
    for (const [source, row] of directories) lines.push('- ' + absolute(source) + ' → ' + absolute(row.backup) + ' · ' + row.status)
    lines.push('')
  }
  lines.push('## 注意事项', '', ...[...warnings].map(text => '- ' + text),
    '- 中间状态 `stopped` 不表示用户取消。准备记录不证明已提交，收到响应也不代表复核通过。缺少确认的操作可能已生效。',
    '- 先保留清单、备份和暂存文件，核对后续批次、思源历史、新旧路径和实际引用。仅复制原件无法恢复引用。', '')
  return { text: lines.join('\n'), complete }
}
