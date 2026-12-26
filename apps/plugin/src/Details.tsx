import { filterLabel, t } from './browserMessages'
import { locale } from './i18n'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, File, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, X } from 'lucide-react'
import type { Asset } from './assets'
import { canPreview, imageBlob } from './workspace'
import { DatabaseRow, Disclosure, DocumentLinks, Findings, ReferenceRows, type LookupContext } from './Lookup'
import { checkDescription, checking, displayCount, systemFileNotice } from './observations'
import { bytes, date, excerptText } from './format'
import { useNightFilter } from './night/useNightFilter'
import { CopyField } from './CopyField'
import { ThumbnailQueue, thumbnailFrame } from './thumbnailQueue'

const icons: Record<string, typeof File> = {
  图片: FileImage, 视频: FileVideo, 音频: FileAudio, 文档: FileText, 压缩包: FileArchive, 代码与文本: FileCode,
}

function Picture({ file, thumbnailKey }: { file: Asset; thumbnailKey?: string }) {
  const queue = useContext(ThumbnailQueue)
  const [cached] = useState(() => thumbnailKey && queue?.peek(thumbnailKey))
  const [url, setUrl] = useState(cached ?? '')
  const [resolution, setResolution] = useState('')
  const ref = useRef<HTMLSpanElement>(null)
  const { path, size, ext, updated } = file
  const filter = useNightFilter(path)
  useEffect(() => {
    if (cached && thumbnailKey && queue) {
      queue.remember(thumbnailKey, cached)
      return
    }
    const request = new AbortController()
    let src = ''
    let cancel: (() => void) | undefined
    let decoding: HTMLImageElement | undefined
    async function load() {
      observer.disconnect()
      try {
        const blob = await imageBlob(path, size!, ext, request.signal)
        if (request.signal.aborted) return
        src = URL.createObjectURL(blob)
        if (thumbnailKey && queue) {
          decoding = new Image()
          decoding.src = src
          await decoding.decode()
          if (request.signal.aborted) return
          const frame = thumbnailFrame(decoding)
          if (frame) {
            URL.revokeObjectURL(src)
            src = ''
            queue.remember(thumbnailKey, frame)
            setUrl(frame)
            return
          }
        }
        if (!request.signal.aborted) setUrl(src)
      } catch {
        // A failed decode falls back to the icon without pinning the blob.
        if (src && !request.signal.aborted) URL.revokeObjectURL(src)
        src = ''
      } finally {
        decoding = undefined
      }
    }
    const observer = new IntersectionObserver(entries => {
      if (request.signal.aborted) return
      cancel?.()
      if (!entries.at(-1)?.isIntersecting) return
      if (thumbnailKey && queue) cancel = queue.schedule(load)
      else void load()
    })
    observer.observe(ref.current!)
    return () => {
      observer.disconnect()
      cancel?.()
      request.abort()
      decoding?.removeAttribute('src')
      if (src) URL.revokeObjectURL(src)
    }
  }, [path, size, ext, updated, thumbnailKey, queue, cached])
  const Icon = icons[file.category] ?? File
  const thumbnail = !!thumbnailKey
  return <span ref={ref} className={thumbnail ? 'thumbnail' : 'picture'}>
    {url ? <img ref={filter} src={url} alt="" onError={() => setUrl('')}
      onLoad={thumbnail ? undefined : ({ currentTarget }) => setResolution(currentTarget.naturalWidth + ' × ' + currentTarget.naturalHeight)} />
      : thumbnail && <Icon />}
    {!thumbnail && resolution && <small>{resolution}</small>}
  </span>
}

export function FileIcon({ file }: { file: Asset }) {
  const Icon = icons[file.category] ?? File
  if (!canPreview(file) || file.size! > 1024 * 1024) return <Icon />
  const key = [file.path, file.size, file.updated, file.statUpdated].join('\0')
  return <Picture key={key} file={file} thumbnailKey={key} />
}

export function Details({ file }: { file: Asset }) {
  return <>
    {canPreview(file) && <Picture key={file.path} file={file} />}
    <dl className="file-fields">
      <dt>{t('fileName')}</dt><dd><CopyField label={t('fileName')} value={file.name} /></dd>
      <dt>{t('assetPath')}</dt><dd><CopyField label={t('assetPath')} value={file.path} /></dd>
    </dl>
    {file.unavailable && <p className="unavailable">{filterLabel(file.unavailable)} {file.observed && date(file.observed)}</p>}
    <small>{filterLabel(file.category)} · {bytes(file.size)} · {date(file.updated)}{file.local === false && ' · ' + t('notDownloaded')}</small>
  </>
}

function ReferenceList({ file, jump, status }: { file: Asset; jump: LookupContext['jump']; status: string }) {
  return <>
    {!status && !file.documents.size && !file.databases.length && <p>{t('noHints')}</p>}
    {file.databases.map(db => {
      const fields = new Map<string, { name: string; count: number }>()
      for (const value of db.values) {
        const key = value.id.split('/')[0]
        fields.set(key, { name: value.field, count: (fields.get(key)?.count ?? 0) + 1 })
      }
      const names = [...fields.values()].map(field => field.name + (field.count > 1 ? ' × ' + field.count : ''))
      return <DatabaseRow key={db.id} name={db.name} detail={t('fields') + ' · ' + names.join(locale() === 'en' ? ', ' : '、')} title={db.id} />
    })}
    <ReferenceRows items={[...file.documents]}>{([id, hints]) => {
      const doc = hints[0]
      const path = doc.hpath || ''
      const split = path.lastIndexOf('/')
      const links = hints.map(hint => 'database' in hint
        ? { target: hint.block_id, kind: '嵌入位置', excerpt: t('database') + ' · ' + hint.database }
        : { target: hint.block_id, kind: '线索', excerpt: excerptText(hint) })
      return <DocumentLinks key={id} links={links}
        name={doc.title || path.slice(split + 1) || id} path={split > 0 ? path.slice(0, split) : ''}
        open={target => jump(target, doc.box)} />
    }}</ReferenceRows>
    <p>{t('quickWarning')}{file.databases.length > 0 && (locale() === 'en' ? ' ' : '') + t('hiddenField')}</p>
  </>
}

function FileReferences({ file, context, status }: { file: Asset; context: LookupContext; status: string }) {
  const [source, setSource] = useState<'latest' | 'previous' | 'quick'>('latest')
  const result = context.state.latest.get(file.path)
  const previous = context.state.previous.get(file.path)
  const observation = source === 'previous' ? previous : source === 'latest' ? result : undefined
  return <>
    {result ? <div className="sources" role="group" aria-label={t('source')}>
      <button aria-pressed={source === 'latest'} onClick={() => setSource('latest')}>
        {result.historical ? t('historical') : t('current')}
      </button>
      {previous && <button title={date(previous.time)} aria-pressed={source === 'previous'}
        onClick={() => setSource('previous')}>{t('previousCheck')}</button>}
      <button aria-pressed={source === 'quick'} onClick={() => setSource('quick')}>{t('quick')}</button>
    </div> : <div className="coverage">{t('quick')} · {t('noFullCheck')}</div>}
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
    <header>{t('refPane')}
      <button className="check-selected" title={files.length ? t('checkSelection', { n: files.length }) : t('selectFirst')}
        disabled={!files.length || busy || state.converting} onClick={query}>{t('checkReferences')}</button>
      <button aria-label={t('collapse')} onClick={close}><X /></button>
    </header>
    <div className="locations" key={files.length === 1 ? files[0].path : 'selection'}>
      {!files.length && <p>{t('selectHelp')}</p>}
      {!!files.length && status && <p>{status}</p>}
      <ReferenceRows items={files}>{file => {
        const result = state.latest.get(file.path)
        const notice = systemFileNotice(file)
        const content = <>
          {notice && <p>{notice}</p>}
          {file.unavailable && <p className="unavailable">{t('fileStatus', { status: filterLabel(file.unavailable) })} {file.observed ? date(file.observed) : '· ' + t('refilter')}</p>}
          {pending.has(file.path) && <p>{t('checkingHint')}</p>}
          <FileReferences key={result?.time} file={file} context={context} status={status} />
        </>
        return files.length > 1
          ? <Disclosure key={file.path} summary={<>
                <ChevronRight /><span title={file.path}>{file.label}{file.detail && <small>{file.detail}</small>}</span>
                <small title={checkDescription(result)}>{pending.has(file.path) ? t('checking')
                  : result ? (result.historical ? t('historical') + ' · ' : '') + t(result.complete ? 'complete' : 'incomplete') + ' ' + displayCount(result)
                    : t('unchecked')}</small>
              </>}>
              {content}
            </Disclosure>
          : <div key={file.path}>
              <div className="reference-file">
                <CopyField label={t('fileName')} value={file.name} caption={file.label} />
                {file.detail && <small>{file.detail}</small>}
              </div>
              {content}
            </div>
      }}</ReferenceRows>
    </div>
  </aside>
}
