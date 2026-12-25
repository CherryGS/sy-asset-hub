import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronRight, Database, File, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, X } from 'lucide-react'
import type { App } from 'siyuan'
import type { Asset } from './assets'
import { canPreview, imageBlob } from './workspace'
import { openLocation } from './navigation'
import { bytes, date } from './format'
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

export function Details({ file, hover }: { file: Asset; hover: boolean }) {
  return <>
    {canPreview(file) && <Picture key={file.path} file={file} />}
    {hover
      ? <CopyField label="文件名" value={file.name} />
      : <dl className="file-fields">
          <dt>文件名</dt><dd><CopyField label="文件名" value={file.name} /></dd>
          <dt>资源路径</dt><dd><CopyField label="资源路径" value={file.path} /></dd>
        </dl>}
    <small>{file.category} · {bytes(file.size)} · {date(file.updated)}{file.local === false && ' · 未下载'}</small>
  </>
}

function ReferenceList({ file, app, status }: { file: Asset; app: App; status: string }) {
  const databaseCount = file.databases.reduce((total, db) => total + db.values.length, 0)
  if (!file.documents.size && !databaseCount) return status ? null : <p>暂未找到引用线索</p>
  return <>
    {databaseCount > 0 && <section>
      <h3>数据库引用<small>{databaseCount} 处</small></h3>
      {file.databases.map(db => {
        const fields = new Map<string, { name: string; count: number }>()
        for (const value of db.values) {
          const key = value.id.split('/')[0]
          fields.set(key, { name: value.field, count: (fields.get(key)?.count ?? 0) + 1 })
        }
        return <div className="reference-source" key={db.id}>
          <Database />
          <div>
            <strong title={db.id}>{db.name}</strong>
            {[...fields].map(([id, field]) => <div key={id} title={id}>
              <small>字段　</small>{field.name}{field.count > 1 && <small> · {field.count} 处</small>}
            </div>)}
          </div>
        </div>
      })}
    </section>}
    {file.documents.size > 0 && <section>
      <h3>关联文档<small>{file.documents.size} 篇</small></h3>
      {[...file.documents].map(([id, hints]) => {
        const doc = hints[0]
        const path = doc.hpath || ''
        const split = path.lastIndexOf('/')
        const title = doc.title || path.slice(split + 1) || id
        const heading = <span className="reference-source">
          <FileText />
          <span>
            <strong>{title}</strong>
            {split > 0 && <small>{path.slice(0, split)}</small>}
          </span>
        </span>
        const multiple = hints.length > 1
        return <div className="reference-document" key={id}>
          {multiple && heading}
          {hints.map((hint, i) => {
            const embedding = 'database' in hint
            const label = embedding ? '嵌入数据库 · ' + hint.database
              : hint.excerpt?.trim() || (multiple ? '查看位置 ' + (i + 1) : '查看引用位置')
            return <button key={(embedding ? 'av-' : '') + hint.block_id}
              title={`在思源中打开 ${path || title}\n${label}\n${hint.block_id}`}
              onClick={() => void openLocation(app, hint.block_id)}>
              {!multiple && heading}
              <span className="reference-target"><span>{label}</span><ArrowUpRight /></span>
            </button>
          })}
        </div>
      })}
    </section>}
  </>
}

export function References({ files, app, status, width, resize, close }: {
  files: Asset[]; app: App; status: string; width: number; resize: (n: number) => void; close: () => void
}) {
  return <aside style={{ width }}>
    <div className="grip" onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          const bounds = event.currentTarget.parentElement!.parentElement!.getBoundingClientRect()
          resize(Math.max(200, Math.min(bounds.width * (bounds.width < 525 ? 0.85 : 0.45), bounds.right - event.clientX)))
        }
      }} />
    <header>引用线索<button aria-label="收起引用" onClick={close}><X /></button></header>
    <div className="locations">
      {!files.length && <p>选择文件，查看关联文档和数据库引用</p>}
      {!!files.length && status && <p>{status}</p>}
      {files.map(file => {
        const content = <ReferenceList file={file} app={app} status={status} />
        return files.length > 1
          ? <details key={file.path}>
              <summary title={file.path}>
                <ChevronRight /><span>{file.label}{file.detail && <small>{file.detail}</small>}</span>
                <small>{file.documents.size || '—'} 篇</small>
              </summary>
              {content}
            </details>
          : <div key={file.path}>
              <div className="reference-file">
                <CopyField label="文件名" value={file.name} caption={file.label} />
                {file.detail && <small>{file.detail}</small>}
              </div>
              {content}
            </div>
      })}
      {!!files.length && <p className="reference-note">
        仅显示索引和关联数据库中的线索，可能遗漏已关闭的笔记本。
        {files.some(file => file.databases.length > 0) && '嵌入的视图可能隐藏该字段。'}
      </p>}
    </div>
  </aside>
}
