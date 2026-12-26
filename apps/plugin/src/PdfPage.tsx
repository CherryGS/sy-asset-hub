import { t } from './browserMessages'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

// SiYuan ships this module with its reader. Use its matching local resources
// and tolerate versions without this entry point by falling back to Open.
type Viewport = { width: number; height: number }
type PdfDocument = {
  numPages: number
  getPage: (page: number) => Promise<{
    getViewport: (options: { scale: number }) => Viewport
    render: (options: { canvas: HTMLCanvasElement; viewport: Viewport }) => {
      promise: Promise<void>; cancel: () => void
    }
    cleanup: () => void
  }>
}
type PdfLibrary = {
  GlobalWorkerOptions: { workerSrc: string }
  getDocument: (options: Record<string, unknown>) => {
    promise: Promise<PdfDocument>
    destroy: () => Promise<void>
  }
}

async function reader() {
  const base = new URL('/stage/protyle/js/pdf/', window.location.origin).href
  const source = base + 'pdf.min.mjs'
  const lib: PdfLibrary = (window as Window & { pdfjsLib?: PdfLibrary }).pdfjsLib ??
    await import(/* @vite-ignore */ source)
  lib.GlobalWorkerOptions.workerSrc ||= base + 'pdf.worker.min.mjs'
  return { base, lib }
}

export function PdfPage({ data, fail }: { data: Uint8Array; fail: () => void }) {
  const [pdf, setPdf] = useState<PdfDocument>()
  const [number, setNumber] = useState(1)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let closed = false
    let task: ReturnType<PdfLibrary['getDocument']> | undefined
    reader().then(async ({ base, lib }) => {
      if (closed) return
      task = lib.getDocument({
        data, isEvalSupported: false, maxImageSize: 16_000_000, stopAtErrors: true,
        cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/',
        wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
      })
      const doc = await task.promise
      if (!closed) setPdf(doc)
    }).catch(() => { if (!closed) fail() })
    return () => {
      closed = true
      void task?.destroy().catch(() => {})
    }
  }, [data, fail])

  useEffect(() => {
    if (!pdf) return
    let closed = false
    let cancel: (() => void) | undefined
    const target = canvas.current!
    pdf.getPage(number).then(async page => {
      if (closed) return
      const { width, height } = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(800 / width, 600 / height) })
      target.width = Math.ceil(viewport.width)
      target.height = Math.ceil(viewport.height)
      const render = page.render({ canvas: target, viewport })
      cancel = () => render.cancel()
      await render.promise
      page.cleanup()
    }).catch(() => { if (!closed) fail() })
    return () => { closed = true; cancel?.() }
  }, [pdf, number, fail])

  return <>
    <div className="preview-stage pdf-page">
      {pdf ? <canvas key={number} ref={canvas} aria-label={t('page', { n: number })} /> : <small>{t('loadingPdf')}</small>}
    </div>
    {pdf && <div className="preview-tools">
      <button aria-label={t('prevPage')} disabled={number <= 1} onClick={() => setNumber(number - 1)}><ChevronLeft /></button>
      <span>{number} / {pdf.numPages}</span>
      <button aria-label={t('nextPage')} disabled={number >= pdf.numPages} onClick={() => setNumber(number + 1)}><ChevronRight /></button>
    </div>}
  </>
}
