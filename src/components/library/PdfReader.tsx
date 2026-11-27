import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask, TextLayer } from 'pdfjs-dist'
import { highlightPdfText } from './pdf-text-highlight'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

type Highlight = { page_start: number | null; page_end: number | null; text: string }

type PageSize = { width: number; height: number }

function PdfPage({ pdf, page, size, width, root, title, excerpt, revealPage }: {
  pdf: PDFDocumentProxy; page: number; size: PageSize; width: number; root: RefObject<HTMLDivElement | null>; title: string; excerpt?: string; revealPage?: number | null
}) {
  const host = useRef<HTMLDivElement>(null)
  const canvasHost = useRef<HTMLDivElement>(null)
  const [nearby, setNearby] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [retry, setRetry] = useState(0)
  const textHost = useRef<HTMLDivElement>(null)
  const highlightHost = useRef<HTMLDivElement>(null)
  const shownExcerpt = useRef<string>(undefined)
  const [match, setMatch] = useState<boolean | null>(null)
  useEffect(() => {
    if (!host.current || !root.current) return
    const observer = new IntersectionObserver(entries => setNearby(entries[0].isIntersecting), { root: root.current, rootMargin: '800px 0px' })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [root])
  useEffect(() => {
    if (!nearby || !width) return
    let cancelled = false
    let task: RenderTask | undefined
    let textLayer: TextLayer | undefined
    let canvas: HTMLCanvasElement | undefined
    let highlightTimer: number | undefined
    const target = canvasHost.current
    const textTarget = textHost.current
    const highlightTarget = highlightHost.current
    async function render() {
      setStatus('loading'); setMatch(null); textTarget?.replaceChildren()
      let pdfPage: PDFPageProxy | undefined
      try {
        pdfPage = await pdf.getPage(page)
        if (cancelled) return
        const view = pdfPage.getViewport({ scale: width / size.width })
        const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4_000_000 / (view.width * view.height)), 8192 / Math.max(view.width, view.height))
        canvas = window.document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(view.width * ratio)); canvas.height = Math.max(1, Math.floor(view.height * ratio))
        canvas.style.width = `${view.width}px`; canvas.style.height = `${view.height}px`
        canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `${title}，第 ${page} 页`)
        task = pdfPage.render({ canvas, viewport: view, transform: [ratio, 0, 0, ratio, 0, 0] })
        await task.promise
        if (cancelled) return
        target?.replaceChildren(canvas)
        setStatus('ready')
        const content = await pdfPage.getTextContent().catch(() => null)
        if (!cancelled && content && textTarget) {
          const { TextLayer } = await import('pdfjs-dist/legacy/build/pdf.mjs')
          if (cancelled) return
          textTarget.style.setProperty('--total-scale-factor', String(view.scale * view.userUnit))
          textLayer = new TextLayer({ textContentSource: content, container: textTarget, viewport: view })
          await textLayer.render()
          if (!cancelled && excerpt && highlightTarget && shownExcerpt.current !== excerpt) {
            const found = highlightPdfText(textTarget, highlightTarget, excerpt)
            setMatch(found)
            if (found) {
              const firstMark = highlightTarget.firstElementChild
              const reader = root.current
              if (page === revealPage && firstMark && reader) {
                const mark = firstMark.getBoundingClientRect()
                const viewport = reader.getBoundingClientRect()
                reader.scrollTo({
                  top: reader.scrollTop + mark.top + mark.height / 2
                    - viewport.top - reader.clientTop - reader.clientHeight / 2,
                  behavior: 'instant',
                })
              }
              highlightTimer = window.setTimeout(() => {
                shownExcerpt.current = excerpt
                highlightTarget.replaceChildren()
              }, 1500)
            }
          }
        }
      } catch {
        if (!cancelled) setStatus('error')
      } finally {
        pdfPage?.cleanup()
        if (cancelled && canvas) { canvas.width = 0; canvas.height = 0 }
      }
    }
    const timer = window.setTimeout(() => { void render() }, 0)
    return () => {
      cancelled = true; window.clearTimeout(timer); window.clearTimeout(highlightTimer); task?.cancel(); textLayer?.cancel(); target?.replaceChildren(); textTarget?.replaceChildren(); highlightTarget?.replaceChildren()
      if (canvas) { canvas.width = 0; canvas.height = 0 }
    }
  }, [pdf, page, size.width, width, nearby, retry, title, excerpt, revealPage, root])
  return <div ref={host} data-pdf-page={page} className="pdf-reader-page" style={{ width, height: width * size.height / size.width }} aria-label={`第 ${page} 页`}>
    <span className="pdf-reader-page-label">第 {page} 页</span>
    <div ref={canvasHost} className="pdf-reader-canvas" />
    {nearby && status === 'loading' && <p className="pdf-reader-page-status" role="status">正在渲染第 {page} 页…</p>}
    {nearby && status === 'error' && <p className="pdf-reader-page-status" role="alert">第 {page} 页暂时无法显示。<button type="button" onClick={() => setRetry(value => value + 1)}>重试此页</button></p>}
    {excerpt && <div ref={highlightHost} className="pdf-reader-highlight" aria-hidden="true" />}
    {excerpt && match === false && <span className="pdf-reader-highlight-status">此页未能匹配引用文字，可查看上方原文片段</span>}
    <div ref={textHost} className="pdf-reader-text-layer" />
  </div>
}

export default function PdfReader({ url, title, highlight }: { url: string; title: string; highlight?: Highlight }) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null)
  const [sizes, setSizes] = useState<PageSize[]>([])
  const [zoom, setZoom] = useState(1)
  const [retry, setRetry] = useState(0)
  const [width, setWidth] = useState(0)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const viewport = useRef<HTMLDivElement>(null)
  const initialPage = highlight?.page_start
  const hasPageLayout = width > 0
  useEffect(() => {
    if (!document || !hasPageLayout || !initialPage) return
    viewport.current?.querySelector(`[data-pdf-page="${initialPage}"]`)?.scrollIntoView({ block: 'start' })
  }, [document, initialPage, hasPageLayout])
  useEffect(() => {
    const host = viewport.current
    if (!host) return
    const observer = new ResizeObserver(() => setWidth(Math.max(1, host.clientWidth - 24)))
    observer.observe(host)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let cancelled = false
    let task: PDFDocumentLoadingTask | undefined
    async function load() {
      setDocument(null); setSizes([]); setBusy(true); setError('')
      try {
        const source = new URL(url, window.location.href)
        if (source.origin !== window.location.origin || !/^\/api\/v1\/library\/books\/[^/]+\/view$/.test(source.pathname)) throw new Error('Invalid PDF source')
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
        if (cancelled) return
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
        if (highlight) source.searchParams.set('reader', 'true')
        task = pdfjs.getDocument({ url: source.href, withCredentials: true,
          cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' })
        const pdf = await task.promise
        // Reserve accurate page heights before rendering so the scrollbar never jumps as pages load.
        const dimensions: PageSize[] = []
        for (let start = 1; start <= pdf.numPages; start += 4) {
          if (cancelled) return
          const batch = await Promise.all(Array.from({ length: Math.min(4, pdf.numPages - start + 1) }, async (_, offset) => {
            const page = await pdf.getPage(start + offset)
            const view = page.getViewport({ scale: 1 })
            page.cleanup()
            return { width: view.width, height: view.height }
          }))
          dimensions.push(...batch)
        }
        if (!cancelled) { setSizes(dimensions); setDocument(pdf); setBusy(false) }
      } catch (failure) {
        if (!cancelled) console.warn('PDF load failed', failure instanceof Error ? failure.message : String(failure))
        if (!cancelled) { setError('PDF 暂时无法显示，请重试或打开原文件。若登录已过期，请重新登录。'); setBusy(false) }
      }
    }
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => { cancelled = true; window.clearTimeout(timer); void task?.destroy().catch(() => undefined) }
  }, [url, retry, highlight])
  return <section className="pdf-reader" aria-label="PDF 阅读区域">
    <nav className="pdf-reader-toolbar" aria-label="PDF 连续阅读与缩放">
      <span>{document ? `共 ${document.numPages} 页 · 向下滑动阅读` : '正在加载'}</span>
      <button type="button" aria-label="缩小 PDF" disabled={!document || zoom <= 1} onClick={() => setZoom(value => Math.max(1, value - .25))}>−</button>
      <button type="button" disabled={!document} onClick={() => setZoom(1)}>{zoom === 1 ? '适应宽度' : `${Math.round(zoom * 100)}%`}</button>
      <button type="button" aria-label="放大 PDF" disabled={!document || zoom >= 2.5} onClick={() => setZoom(value => Math.min(2.5, value + .25))}>＋</button>
    </nav>
    {busy && <p className="pdf-reader-message" role="status">正在准备连续阅读…</p>}
    {error && <p className="pdf-reader-message" role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>重试</button> <a href={url} target="_blank" rel="noopener noreferrer">打开原文件</a></p>}
    <div className="pdf-reader-viewport" ref={viewport} aria-busy={busy} tabIndex={0} aria-label="PDF 全文，可连续向下滚动阅读">
      {document && width > 0 && <div className="pdf-reader-pages">
        {sizes.map((size, index) => <PdfPage key={index} pdf={document} page={index + 1} size={size} width={width * zoom} root={viewport} title={title}
          revealPage={initialPage}
          excerpt={initialPage && index + 1 >= initialPage && index + 1 <= (highlight?.page_end ?? initialPage) ? highlight?.text : undefined} />)}
      </div>}
    </div>
  </section>
}

