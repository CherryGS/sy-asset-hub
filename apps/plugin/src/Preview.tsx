import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ExternalLink, Minus, Pause, Play, Plus, Volume2, VolumeX } from 'lucide-react'
import type { Asset } from './assets'
import { CopyField } from './CopyField'
import { bytes, date } from './format'
import { canOpen } from './navigation'
import { PdfPage } from './PdfPage'
import { previewContent, previewKind } from './previewContent'

function ZoomImage({ url, size, fail }: { url: string; size: (value: string) => void; fail: () => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const [level, setLevel] = useState(0)
  const scale = 2 ** level
  useLayoutEffect(() => {
    const box = stage.current!
    box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
    box.scrollTop = (box.scrollHeight - box.clientHeight) / 2
  }, [level])
  useEffect(() => {
    const box = stage.current!
    function zoom(event: WheelEvent) {
      if (!event.deltaY || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      setLevel(n => Math.min(3, Math.max(0, n - Math.sign(event.deltaY))))
    }
    box.addEventListener('wheel', zoom, { passive: false })
    return () => box.removeEventListener('wheel', zoom)
  }, [])
  return <>
    <div ref={stage} className={'preview-stage zoom-image' + (level ? ' enlarged' : '')}
      onPointerDown={event => {
        if (level && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const box = event.currentTarget
        if (box.hasPointerCapture(event.pointerId)) box.scrollBy(-event.movementX, -event.movementY)
      }}>
      <img src={url} draggable={false} alt="" style={{ width: scale * 100 + '%', height: scale * 100 + '%' }}
        onLoad={({ currentTarget: img }) => size(img.naturalWidth + ' × ' + img.naturalHeight)} onError={fail} />
    </div>
    <div className="preview-tools">
      <button title="缩小" aria-label="缩小" disabled={level === 0} onClick={() => setLevel(level - 1)}><Minus /></button>
      <button title="适应窗口" aria-label="适应窗口" onClick={() => setLevel(0)}>{level ? scale + '×' : '适应'}</button>
      <button title="放大" aria-label="放大" disabled={level === 3} onClick={() => setLevel(level + 1)}><Plus /></button>
    </div>
  </>
}

function playbackTime(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function Player({ url, video, fail }: { url: string; video: boolean; fail: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  useLayoutEffect(() => {
    const media = ref.current!
    media.src = url
    return () => {
      media.pause()
      media.removeAttribute('src')
      media.load()
    }
  }, [url])
  function toggle() {
    const media = ref.current!
    if (!media.paused) media.pause()
    else void media.play().catch(error => {
      if (media === ref.current && error.name !== 'AbortError') fail()
    })
  }
  // Keep keyboard focus in the popup. Native player controls swallow Escape.
  const Media = video ? 'video' : 'audio'
  return <>
    <Media ref={ref} playsInline disablePictureInPicture muted={muted} preload={video ? 'auto' : 'metadata'}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={fail}
      onDurationChange={({ currentTarget }) => setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)}
      onTimeUpdate={({ currentTarget }) => setTime(currentTarget.currentTime)} />
    <div className="playback">
      <button aria-label={playing ? '暂停' : '播放'} onClick={toggle}>{playing ? <Pause /> : <Play />}</button>
      <input type="range" aria-label="播放进度" min={0} max={duration} step="any" disabled={!duration}
        value={time} aria-valuetext={playbackTime(time)}
        onChange={event => { ref.current!.currentTime = event.currentTarget.valueAsNumber }} />
      <span>{playbackTime(time)} / {playbackTime(duration)}</span>
      <button aria-label={muted ? '取消静音' : '静音'} onClick={() => setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</button>
    </div>
  </>
}

type Content = Awaited<ReturnType<typeof previewContent>>

export function Preview({ file, open }: { file: Asset; open: () => void }) {
  const [content, setContent] = useState<Content>()
  const [url, setUrl] = useState('')
  const [resolution, setResolution] = useState('')
  const [failed, setFailed] = useState(false)
  const fail = useCallback(() => setFailed(true), [])
  const kind = previewKind(file)
  useEffect(() => {
    if (!kind || failed) return
    const request = new AbortController()
    let src = ''
    previewContent(file, request.signal).then(result => {
      if (request.signal.aborted || !result) return
      if ('blob' in result) {
        src = URL.createObjectURL(result.blob)
        setUrl(src)
      }
      setContent(result)
    }).catch(() => { if (!request.signal.aborted) fail() })
    return () => {
      request.abort()
      if (src) URL.revokeObjectURL(src)
    }
  }, [file, kind, failed, fail])

  return <>
    {failed ? <p>暂时无法预览</p> : <>
      {kind && !content && <p>正在读取…</p>}
      {content?.kind === 'image' && <ZoomImage url={url} size={setResolution} fail={fail} />}
      {content?.kind === 'pdf' && <PdfPage data={content.data} fail={fail} />}
      {content?.kind === 'text' && <>
        <pre tabIndex={0}>{content.text}</pre>
        {content.truncated && <small>仅显示开头部分</small>}
      </>}
      {(content?.kind === 'video' || content?.kind === 'audio') &&
        <Player url={url} video={content.kind === 'video'} fail={fail} />}
    </>}
    <div className="preview-info">
      <CopyField label="文件名" value={file.name} />
      <div>
        <small>{file.category} · {bytes(file.size)} · {resolution || date(file.updated)}{file.local === false && ' · 未下载'}</small>
        {canOpen(file) && <button title="在思源中打开" onClick={open}><ExternalLink />打开</button>}
      </div>
    </div>
  </>
}
