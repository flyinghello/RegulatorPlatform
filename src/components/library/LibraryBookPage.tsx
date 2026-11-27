import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, PointerEvent } from 'react'
import { ArrowLeft, Download, GripHorizontal, GripVertical, MessageCircle, RefreshCw, Sparkles, X } from 'lucide-react'
import { LibraryEvidence } from './LibraryEvidence'
import { LibraryBookChat } from './LibraryBookChat'
import { isActiveAiJob, wikiApi } from '../../lib/wiki-api'
import { createClientId } from '../../lib/client-id'
import { startLibrarySummaryPoll } from './library-summary-poll'
import type { LibraryEvidenceFields } from './library-evidence'
import './library-chat.css'
import './library-book-page.css'

const PdfReader = lazy(() => import('./PdfReader'))
// Keep the AI workspace implementation in place while it is temporarily unavailable.
const SHOW_LIBRARY_AI_WORKSPACE = false

type BookContent =
  | { kind: 'pdf'; title: string; url: string }
  | { kind: 'text'; title: string; content: string }
type BookSummary = LibraryEvidenceFields & { status: 'ready' | 'pending' | 'failed'; summary: string | null; error?: string | null; is_custom?: boolean; prompt?: string }

async function responseError(response: Response, fallback: string) {
  const data = await response.json().catch(() => null) as { detail?: string } | null
  return new Error(data?.detail || fallback)
}

function constrainAiWidth(width: number) {
  return Math.min(Math.max(280, width), Math.max(280, Math.min(window.innerWidth - 360, window.innerWidth * .7)))
}

function constrainMobileAiHeight(height: number) {
  const minimum = Math.min(240, Math.max(160, window.innerHeight - 120))
  return Math.min(Math.max(minimum, height), Math.max(minimum, window.innerHeight - 120))
}

export default function LibraryBookPage({ bookId }: { bookId: string }) {
  return <LibraryBookContentPage key={bookId} bookId={bookId} />
}

function LibraryBookContentPage({ bookId }: { bookId: string }) {
  const [book, setBook] = useState<BookContent | null>(null)
  const [readerError, setReaderError] = useState('')
  const [readerAttempt, setReaderAttempt] = useState(0)
  const [summary, setSummary] = useState<BookSummary | null>(null)
  const [summaryError, setSummaryError] = useState('')
  const [summaryAttempt, setSummaryAttempt] = useState(0)
  const [summaryPollingPaused, setSummaryPollingPaused] = useState(false)
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState === 'visible')
  // On compact screens, open the document first and let the top controls enter the AI workspace.
  // Desktop retains the side-by-side reader and summary experience.
  const [summaryOpen, setSummaryOpen] = useState(() => SHOW_LIBRARY_AI_WORKSPACE && !window.matchMedia('(max-width: 900px)').matches)
  const [chatOpen, setChatOpen] = useState(false)
  const [summaryEditorOpen, setSummaryEditorOpen] = useState(false)
  const [customPrompt, setCustomPrompt] = useState('')
  const [summaryBusy, setSummaryBusy] = useState(false)
  const [summaryActionError, setSummaryActionError] = useState('')
  const [summaryJobAttempt, setSummaryJobAttempt] = useState(0)
  const [aiWidth, setAiWidth] = useState<number | null>(null)
  const [mobileAiHeight, setMobileAiHeight] = useState<number | null>(null)
  const aiPanel = useRef<HTMLElement>(null)
  const resizeStart = useRef<{ x: number; width: number } | null>(null)
  const mobileResizeStart = useRef<{ y: number; height: number } | null>(null)
  const summaryAction = useRef<AbortController | null>(null)
  const summaryWatch = useRef<{ bookId: string; attempt: number; startedAt: number; terminal: boolean } | null>(null)

  useEffect(() => () => { summaryAction.current?.abort(); summaryAction.current = null }, [bookId])

  useEffect(() => {
    const onVisibility = () => setPageVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    const onResize = () => {
      setAiWidth(previous => previous === null ? null : constrainAiWidth(previous))
      setMobileAiHeight(previous => previous === null ? null : constrainMobileAiHeight(previous))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  function beginResize(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !aiPanel.current) return
    event.preventDefault()
    resizeStart.current = { x: event.clientX, width: aiPanel.current.getBoundingClientRect().width }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function updateResize(event: PointerEvent<HTMLButtonElement>) {
    if (resizeStart.current) setAiWidth(constrainAiWidth(resizeStart.current.width + resizeStart.current.x - event.clientX))
  }

  function endResize(event: PointerEvent<HTMLButtonElement>) {
    resizeStart.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    const delta = event.key === 'ArrowLeft' ? 32 : event.key === 'ArrowRight' ? -32 : 0
    if (!delta || !aiPanel.current) return
    event.preventDefault()
    setAiWidth(constrainAiWidth((aiWidth ?? aiPanel.current.getBoundingClientRect().width) + delta))
  }

  function beginMobileResize(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !aiPanel.current || !window.matchMedia('(max-width: 900px)').matches) return
    event.preventDefault()
    mobileResizeStart.current = { y: event.clientY, height: aiPanel.current.getBoundingClientRect().height }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function updateMobileResize(event: PointerEvent<HTMLButtonElement>) {
    if (mobileResizeStart.current) setMobileAiHeight(constrainMobileAiHeight(mobileResizeStart.current.height + mobileResizeStart.current.y - event.clientY))
  }

  function endMobileResize(event: PointerEvent<HTMLButtonElement>) {
    mobileResizeStart.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function resizeMobileWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    const delta = event.key === 'ArrowUp' ? 32 : event.key === 'ArrowDown' ? -32 : 0
    if (!delta || !aiPanel.current) return
    event.preventDefault()
    setMobileAiHeight(constrainMobileAiHeight((mobileAiHeight ?? aiPanel.current.getBoundingClientRect().height) + delta))
  }

  useEffect(() => {
    const controller = new AbortController()
    void fetch(`/api/v1/library/books/${encodeURIComponent(bookId)}/content`, { credentials: 'include', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw await responseError(response, '无法打开法规内容')
        const data = await response.json() as Partial<BookContent>
        if (controller.signal.aborted) return
        if (data.kind === 'pdf' && typeof data.url === 'string' && typeof data.title === 'string') {
          setBook({ kind: 'pdf', url: data.url, title: data.title })
        } else if (data.kind === 'text' && typeof data.content === 'string' && typeof data.title === 'string') {
          setBook({ kind: 'text', content: data.content, title: data.title })
        } else throw new Error('该法规暂不支持在线阅读')
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setReaderError(failure instanceof Error ? failure.message : '无法打开法规内容')
      })
    return () => controller.abort()
  }, [bookId, readerAttempt])

  useEffect(() => {
    if (!book) return
    const previousTitle = document.title
    document.title = `${book.title} · 法规阅读`
    return () => { document.title = previousTitle }
  }, [book])

  useEffect(() => {
    if (!book || !summaryOpen || chatOpen || summaryBusy || !pageVisible) return
    if (!summaryWatch.current || summaryWatch.current.bookId !== bookId || summaryWatch.current.attempt !== summaryAttempt) {
      summaryWatch.current = { bookId, attempt: summaryAttempt, startedAt: Date.now(), terminal: false }
    }
    const watch = summaryWatch.current
    if (watch.terminal) return
    return startLibrarySummaryPoll<BookSummary>({
      startedAt: watch.startedAt,
      load: async signal => {
        const response = await fetch(`/api/v1/library/books/${encodeURIComponent(bookId)}/summary`, { credentials: 'include', signal })
        if (!response.ok) throw await responseError(response, '无法读取 AI 总结')
        return response.json() as Promise<BookSummary>
      },
      onResult: data => {
        watch.terminal = data.status !== 'pending'
        setSummary(data)
        setSummaryError('')
      },
      onError: error => { watch.terminal = true; setSummaryError(error.message) },
      onLimit: () => { watch.terminal = true; setSummaryPollingPaused(true) },
    })
  }, [bookId, book, summaryOpen, summaryAttempt, chatOpen, summaryBusy, pageVisible])

  useEffect(() => {
    return startLibrarySummaryPoll({
      startedAt: Date.now(),
      load: async signal => {
        const jobs = (await wikiApi.jobs({ bookId }, signal)).filter(job => job.kind.includes('summary'))
        return { status: jobs.some(isActiveAiJob) ? 'pending' : 'ready', jobs }
      },
      onResult: ({ jobs }) => {
        const running = jobs.some(isActiveAiJob)
        if (!summaryAction.current) setSummaryBusy(running)
        if (running) return
        const latest = jobs[0]
        if (latest?.status === 'failed') setSummaryActionError('上次总结任务未完成，可以重新提交。')
        // The server keeps full-text evidence and the personal override in the
        // existing summary API; reading it also restores completed jobs on return.
        if (latest?.status === 'succeeded') {
          setSummaryError('')
          setSummaryAttempt(value => value + 1)
        }
      },
      onError: failure => { setSummaryBusy(false); setSummaryActionError(`${failure.message}，可刷新状态重试。后台任务仍会继续。`) },
      onLimit: () => { setSummaryBusy(false); setSummaryActionError('自动刷新已暂停，后台总结仍会继续。请刷新状态查看结果。') },
    })
  }, [bookId, summaryJobAttempt])

  function refreshSummary() {
    setSummaryError('')
    setSummaryPollingPaused(false)
    setSummaryAttempt(value => value + 1)
    setSummaryJobAttempt(value => value + 1)
  }

  function openAiWorkspace(mode: 'summary' | 'chat') {
    setSummaryOpen(true)
    setChatOpen(mode === 'chat')
  }

  async function generateSharedSummary() {
    if (summaryAction.current || summaryBusy) return
    const controller = new AbortController()
    summaryAction.current = controller
    setSummaryBusy(true)
    setSummaryActionError('')
    let submitted = false
    try {
      await wikiApi.createBookSummary(bookId, createClientId())
      submitted = true
      if (controller.signal.aborted) return
      setSummaryEditorOpen(false)
      setSummaryError('')
      setSummaryJobAttempt(value => value + 1)
    } catch (failure) {
      if (!controller.signal.aborted) setSummaryActionError(failure instanceof Error ? failure.message : '共享总结提交失败')
    } finally {
      if (summaryAction.current === controller) summaryAction.current = null
      if (!controller.signal.aborted && !submitted) setSummaryBusy(false)
    }
  }

  async function regenerateSummary(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (summaryAction.current || summary?.status !== 'ready' || !summary.summary || !customPrompt.trim()) return
    const controller = new AbortController()
    summaryAction.current = controller
    setSummaryBusy(true)
    setSummaryActionError('')
    let submitted = false
    try {
      await wikiApi.createPrivateBookSummary(bookId, customPrompt.trim(), createClientId())
      submitted = true
      if (controller.signal.aborted) return
      setSummaryEditorOpen(false)
      setSummaryJobAttempt(value => value + 1)
    } catch (failure) {
      if (!controller.signal.aborted) setSummaryActionError(failure instanceof Error ? failure.message : '重新总结失败')
    } finally {
      if (summaryAction.current === controller) summaryAction.current = null
      if (!controller.signal.aborted && !submitted) setSummaryBusy(false)
    }
  }

  async function restoreDefaultSummary() {
    if (summaryAction.current) return
    const controller = new AbortController()
    summaryAction.current = controller
    setSummaryBusy(true)
    setSummaryActionError('')
    try {
      const response = await fetch(`/api/v1/library/books/${encodeURIComponent(bookId)}/summary/custom`, {
        method: 'DELETE', credentials: 'include', signal: controller.signal,
      })
      if (!response.ok) throw await responseError(response, '恢复默认总结失败')
      const data = await response.json() as BookSummary
      if (controller.signal.aborted) return
      setSummary(data)
      setSummaryError('')
      setSummaryEditorOpen(false)
      refreshSummary()
    } catch (failure) {
      if (!controller.signal.aborted) setSummaryActionError(failure instanceof Error ? failure.message : '恢复默认总结失败')
    } finally {
      if (summaryAction.current === controller) summaryAction.current = null
      if (!controller.signal.aborted) setSummaryBusy(false)
    }
  }

  return <section className="library-book-page" aria-label="法规阅读">
    <header className="library-book-page__header">
      <a href="/#qa" className="library-book-page__back"><ArrowLeft size={17} />返回法规书架</a>
      <div className="library-book-page__title"><h1>{book?.title || '法规阅读'}</h1></div>
      {book && <div className="library-book-page__header-actions">
        {SHOW_LIBRARY_AI_WORKSPACE && <>
          <button type="button" onClick={() => summaryOpen && !chatOpen ? setSummaryOpen(false) : openAiWorkspace('summary')} aria-expanded={summaryOpen && !chatOpen} aria-controls="library-book-summary"><Sparkles size={16} />{summaryOpen && !chatOpen ? '关闭 AI 总结' : 'AI 总结'}</button>
          <button type="button" onClick={() => openAiWorkspace('chat')} aria-expanded={summaryOpen && chatOpen} aria-controls="library-book-summary"><MessageCircle size={16} />AI 提问</button>
        </>}
        <a className="library-book-page__download" href={`/api/v1/library/books/${encodeURIComponent(bookId)}/file`}><Download size={16} />下载原文件</a>
      </div>}
    </header>
    <div className={`library-book-page__layout${summaryOpen ? '' : ' is-summary-closed'}`} style={{
      ...(summaryOpen && aiWidth !== null ? { gridTemplateColumns: `minmax(0, 1fr) ${aiWidth}px` } : {}),
      ...(mobileAiHeight !== null ? { '--library-mobile-ai-height': `${mobileAiHeight}px` } : {}),
    }}>
      <section className="library-book-page__document" aria-label="法规原文">
        {readerError ? <div className="library-book-page__message" role="alert"><p>{readerError}</p><button type="button" onClick={() => { setBook(null); setReaderError(''); setReaderAttempt(value => value + 1) }}><RefreshCw size={15} />重新加载</button></div>
          : !book ? <p className="library-book-page__message" role="status">正在加载法规原文…</p>
            : book.kind === 'pdf' ? <Suspense fallback={<p className="library-book-page__message" role="status">正在加载 PDF 阅读器…</p>}><PdfReader key={bookId} url={book.url} title={book.title} /></Suspense>
              : <div className="library-book-page__text" tabIndex={0}><pre>{book.content || '该文件没有可显示的正文。'}</pre></div>}
      </section>
      {SHOW_LIBRARY_AI_WORKSPACE && summaryOpen && <aside ref={aiPanel} id="library-book-summary" className={`library-book-page__summary${chatOpen ? ' is-chat-open' : ''}`} aria-labelledby="library-summary-title">
        <button type="button" className="library-book-page__resize-handle" aria-label="调整 AI 对话面板宽度" title="拖动调整宽度；也可用左右方向键" onPointerDown={beginResize} onPointerMove={updateResize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={resizeWithKeyboard}><GripVertical size={17} aria-hidden="true" /></button>
        <button type="button" className="library-book-page__mobile-resize-handle" aria-label="调整 AI 面板高度" title="上下拖动调整高度；也可用上下方向键" onPointerDown={beginMobileResize} onPointerMove={updateMobileResize} onPointerUp={endMobileResize} onPointerCancel={endMobileResize} onKeyDown={resizeMobileWithKeyboard}><GripHorizontal size={20} aria-hidden="true" /></button>
        <div className="library-book-page__assistant"><img src="/assets/doctor-idle.png" alt="法规阅读助手" /><span>{chatOpen ? <MessageCircle size={15} /> : <Sparkles size={15} />}{chatOpen ? 'AI 提问' : 'AI 总结'}</span><button type="button" onClick={() => { setSummaryOpen(false); setChatOpen(false) }} aria-label="关闭 AI 助手"><X size={17} /></button></div>
        <h2 id="library-summary-title">{chatOpen ? '法规文档问答' : '这份法规讲了什么？'}</h2>
        <button type="button" className="library-book-page__chat-toggle" onClick={() => setChatOpen(value => !value)} aria-expanded={chatOpen}>{chatOpen ? '返回 AI 总结' : '对这篇文档提问'}</button>
        {chatOpen ? <LibraryBookChat bookId={bookId} /> : <>
          <div className="library-book-page__summary-tools">
            {summary?.status === 'ready' && summary.summary
              ? <button type="button" disabled={summaryBusy} onClick={() => { setCustomPrompt(summary.is_custom ? summary.prompt || '' : ''); setSummaryActionError(''); setSummaryEditorOpen(value => !value) }}><RefreshCw size={15} />重新总结</button>
              : <button type="button" disabled={summaryBusy || !book} onClick={() => void generateSharedSummary()}><Sparkles size={15} />{summaryBusy ? '正在生成…' : '生成共享总结'}</button>}
            <button type="button" disabled={summaryBusy} onClick={refreshSummary}>刷新状态</button>
            {summary?.is_custom && <button type="button" disabled={summaryBusy} onClick={() => void restoreDefaultSummary()}>恢复默认总结</button>}
          </div>
          {summaryEditorOpen && summary?.status === 'ready' && summary.summary && <form className="library-book-page__summary-form" onSubmit={event => void regenerateSummary(event)}>
            <label htmlFor="library-summary-prompt">补充要求（仅自己可见）</label>
            <textarea id="library-summary-prompt" value={customPrompt} required maxLength={2000} rows={4} disabled={summaryBusy} onChange={event => setCustomPrompt(event.target.value)} placeholder="例如：重点说明适用范围和执行步骤" />
            <p>根据本篇法规原文重新生成，仅你自己能看到这份总结。</p>
            <div><button type="button" disabled={summaryBusy} onClick={() => setSummaryEditorOpen(false)}>取消</button><button type="submit" disabled={summaryBusy}>{summaryBusy ? '正在重新总结…' : '生成我的总结'}</button></div>
          </form>}
          {summaryBusy && <p className="library-book-page__summary-status" role="status">正在后台生成总结，离开页面后仍会继续；重新进入即可查看。</p>}
          {summaryActionError && <p className="library-book-page__summary-action-error" role="alert">{summaryActionError}</p>}
          {summaryError || summary?.status === 'failed' ? <div className="library-book-page__summary-error" role="alert"><p>{summaryError || summary?.error || '总结尚未就绪，请点击“生成共享总结”重试。'}</p></div>
              : summary?.status === 'ready' && summary.summary ? <><p className="library-book-page__scope">{summary.is_custom ? '我的总结' : '共享总结 · 已保存，可直接查看'}{summary.is_custom && summary.prompt ? ` · 补充要求：${summary.prompt}` : ''}</p><LibraryEvidence content={summary.summary} sources={summary.sources} coverage={summary.coverage} sourceScope={summary.source_scope} /></>
              : <p className="library-book-page__summary-status" role="status">{summaryPollingPaused ? '本轮自动刷新已结束，请点击“刷新状态”继续查看。' : summary?.status === 'pending' ? '正在分析法规原文，完成后将自动显示。' : '正在读取预处理总结…'}</p>}
          <p className="library-book-page__summary-note">总结供快速了解内容，具体要求请以左侧原文为准。</p>
        </>}
      </aside>}
    </div>
  </section>
}
