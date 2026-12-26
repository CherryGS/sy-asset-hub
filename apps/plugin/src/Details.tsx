import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, File, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, X } from 'lucide-react'
import type { Asset } from './assets'
import { canPreview, imageBlob } from './workspace'
import { DatabaseRow, Disclosure, DocumentLinks, Findings, ReferenceRows, type LookupContext } from './Lookup'
import { checkDescription, checking, displayCount, systemFileNotice } from './observations'
import { bytes, date, excerptText } from './format'
import { CopyField } from './CopyField'

const icons: Record<string, typeof File> = {
  图片: FileImage, 视频: FileVideo, 音频: FileAudio, 文档: FileText, 压缩包: FileArchive, 代码与文本: FileCode,
}

function Picture({ file, thumbnail = false }: { file: Asset; thumbnail?: boolean }) {
  const [url, setUrl] = useState('')
  const [resolution, setResolution] = useState('')
  const ref = useRef<HTMLSpanElement>(null)
  const { path, size, ext, updated } = file
  useEffect(() => {
    const request = new AbortController()
    let src = ''
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || request.signal.aborted) return
      observer.disconnect()
      imageBlob(path, size!, ext, request.signal).then(blob => {
        if (!request.signal.aborted) {
          src = URL.createObjectURL(blob)
          setUrl(src)
        }
      }).catch(() => {}) // Keep the icon or metadata if the file is unavailable.
    })
    observer.observe(ref.current!)
    return () => {
      observer.disconnect()
      request.abort()
      if (src) URL.revokeObjectURL(src)
    }
  }, [path, size, ext, updated])
  const Icon = icons[file.category] ?? File
  return <span ref={ref} className={thumbnail ? 'thumbnail' : 'picture'}>
    {url ? <img src={url} alt="" onError={() => setUrl('')}
      onLoad={({ currentTarget }) => setResolution(currentTarget.naturalWidth + ' × ' + currentTarget.naturalHeight)} />
      : thumbnail && <Icon />}
    {!thumbnail && resolution && <small>{resolution}</small>}
  </span>
}

export function FileIcon({ file }: { file: Asset }) {
  const Icon = icons[file.category] ?? File
  return canPreview(file) && file.size! <= 1024 * 1024 ? <Picture file={file} thumbnail /> : <Icon />
}

export function Details({ file }: { file: Asset }) {
  return <>
    {canPreview(file) && <Picture key={file.path} file={file} />}
    <dl className="file-fields">
      <dt>文件名</dt><dd><CopyField label="文件名" value={file.name} /></dd>
      <dt>资源路径</dt><dd><CopyField label="资源路径" value={file.path} /></dd>
    </dl>
    {file.unavailable && <p className="unavailable">{file.unavailable} {file.observed && date(file.observed)}</p>}
    <small>{file.category} · {bytes(file.size)} · {date(file.updated)}{file.local === false && ' · 未下载'}</small>
  </>
}

function ReferenceList({ file, jump, status }: { file: Asset; jump: LookupContext['jump']; status: string }) {
  return <>
    {!status && !file.documents.size && !file.databases.length && <p>暂未找到引用线索</p>}
    {file.databases.map(db => {
      const fields = new Map<string, { name: string; count: number }>()
      for (const value of db.values) {
        const key = value.id.split('/')[0]
        fields.set(key, { name: value.field, count: (fields.get(key)?.count ?? 0) + 1 })
      }
      const names = [...fields.values()].map(field => field.name + (field.count > 1 ? ' × ' + field.count : ''))
      return <DatabaseRow key={db.id} name={db.name} detail={'字段 · ' + names.join('、')} title={db.id} />
    })}
    <ReferenceRows items={[...file.documents]}>{([id, hints]) => {
      const doc = hints[0]
      const path = doc.hpath || ''
      const split = path.lastIndexOf('/')
      const links = hints.map(hint => 'database' in hint
        ? { target: hint.block_id, kind: '嵌入位置', excerpt: '数据库 · ' + hint.database }
        : { target: hint.block_id, kind: '线索', excerpt: excerptText(hint) })
      return <DocumentLinks key={id} links={links}
        name={doc.title || path.slice(split + 1) || id} path={split > 0 ? path.slice(0, split) : ''}
        open={target => jump(target, doc.box)} />
    }}</ReferenceRows>
    <p>快速线索可能遗漏已关闭的笔记本。{file.databases.length > 0 && '嵌入视图可能隐藏该字段。'}</p>
  </>
}

function FileReferences({ file, context, status }: { file: Asset; context: LookupContext; status: string }) {
  const [source, setSource] = useState<'latest' | 'previous' | 'quick'>('latest')
  const result = context.state.latest.get(file.path)
  const previous = context.state.previous.get(file.path)
  const observation = source === 'previous' ? previous : source === 'latest' ? result : undefined
  return <>
    {result ? <div className="sources" role="group" aria-label="引用来源">
      <button aria-pressed={source === 'latest'} onClick={() => setSource('latest')}>
        {result.historical ? '历史记录' : '本次查询'}
      </button>
      {previous && <button title={date(previous.time)} aria-pressed={source === 'previous'}
        onClick={() => setSource('previous')}>上次记录</button>}
      <button aria-pressed={source === 'quick'} onClick={() => setSource('quick')}>快速线索</button>
    </div> : <div className="coverage">快速线索 · 尚未完整查询</div>}
    {observation ? <Findings context={context} file={file} observation={observation} />
      : <ReferenceList file={file} jump={context.jump} status={status} />}
  </>
}

export function References({ files, context, query, status, width, resize, close }: {
  files: Asset[]; context: LookupContext; query: () => void; status: string; width: number; resize: (n: number) => void; close: () => void
}) {
  const { state } = context
  const busy = checking(state)
  const pending = useMemo(() => new Set(busy ? state.paths : []), [busy, state.paths])
  return <aside style={{ width }}>
    <div className="grip" onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          const bounds = event.currentTarget.parentElement!.parentElement!.getBoundingClientRect()
          resize(Math.max(200, Math.min(bounds.width * (bounds.width < 525 ? 0.85 : 0.45), bounds.right - event.clientX)))
        }
      }} />
    <header>引用
      <button className="check-selected" title={files.length ? '完整查询选中的 ' + files.length + ' 个文件' : '请先选择文件'}
        disabled={!files.length || busy} onClick={query}>查询引用</button>
      <button aria-label="收起引用" onClick={close}><X /></button>
    </header>
    <div className="locations" key={files.length === 1 ? files[0].path : 'selection'}>
      {!files.length && <p>选择文件，查看关联文档和数据库引用</p>}
      {!!files.length && status && <p>{status}</p>}
      <ReferenceRows items={files}>{file => {
        const result = state.latest.get(file.path)
        const notice = systemFileNotice(file)
        const content = <>
          {notice && <p>{notice}</p>}
          {file.unavailable && <p className="unavailable">文件{file.unavailable} {file.observed ? date(file.observed) : '· 等待重新筛选'}</p>}
          {pending.has(file.path) && <p>正在查询，原有结果仅供参考。</p>}
          <FileReferences key={result?.time} file={file} context={context} status={status} />
        </>
        return files.length > 1
          ? <Disclosure key={file.path} summary={<>
                <ChevronRight /><span title={file.path}>{file.label}{file.detail && <small>{file.detail}</small>}</span>
                <small title={checkDescription(result)}>{pending.has(file.path) ? '查询中'
                  : result ? (result.historical ? '历史 · ' : '') + (result.complete ? '已查全 ' : '未查全 ') + displayCount(result)
                    : '未查询'}</small>
              </>}>
              {content}
            </Disclosure>
          : <div key={file.path}>
              <div className="reference-file">
                <CopyField label="文件名" value={file.name} caption={file.label} />
                {file.detail && <small>{file.detail}</small>}
              </div>
              {content}
            </div>
      }}</ReferenceRows>
    </div>
  </aside>
}
