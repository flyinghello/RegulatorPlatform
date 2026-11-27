import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, BookOpen, CircleStop, History, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { isActiveAiJob, wikiApi, type WikiReference } from '../../lib/wiki-api'
import { useNavigationStack, useStackPanel } from '../../navigation/NavigationStack'
import { routeHash } from '../../navigation/stack-model'
import { startLibrarySummaryPoll } from './library-summary-poll'
import { LibraryMarkdown } from './LibraryMarkdown'
import './library-chat.css'
import { createClientId } from '../../lib/client-id'
import { SelectField } from '../ui/SelectField'

type Turn = { id: string; question: string; answer: string; references: WikiReference[]; state: 'loading' | 'done' | 'stopped' | 'error'; error?: string }
type Thread = { id: string; scopeId?: string; title: string }
type LibraryBook = { id: string; title: string; filename: string; content_type: string; size: number; status: 'draft' | 'published'; url: string }

function messagesToTurns(messages: { role: 'user' | 'assistant'; content: string; references: WikiReference[] }[]): Turn[] {
  const restored: Turn[] = []
  for (const item of messages) {
    if (item.role === 'user') restored.push({ id: createClientId(), question: item.content, answer: '', references: [], state: 'loading' })
    else if (restored.length) { const last = restored.at(-1)!; last.answer = item.content; last.references = item.references; last.state = 'done' }
  }
  return restored.map((turn) => turn.state === 'loading' ? { ...turn, state: 'error' as const, error: '该次提问在页面刷新或服务切换前未完成，可重新提问。' } : turn)
}

function bookSize(size: number) { return size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.ceil(size / 1024))} KB` }

function bookPublicationDate(book: LibraryBook): string | null {
  for (const source of [book.filename, book.title]) {
    const dates = source.matchAll(/(?<![0-9])(19[0-9]{2}|20[0-9]{2})[-._年]?([01][0-9])[-._月]?([0-3][0-9])日?(?![0-9])/g)
    for (const [, year, month, day] of dates) {
      const date = `${year}-${month}-${day}`
      const parsed = new Date(date)
      if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) return date
    }
  }
  return null
}

/** Published organization regulations use the server's shared AI configuration. */
const libraryScopeId = 'organization'
export default function LibraryChat() {
  const { navigate } = useNavigationStack()
  const [connection, setConnection] = useState<'loading' | 'ready' | 'error'>('loading')
  const [connectionError, setConnectionError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [threads, setThreads] = useState<Thread[]>([])
  const [books, setBooks] = useState<LibraryBook[]>([])
  const [bookQuery, setBookQuery] = useState('')
  const [bookSort, setBookSort] = useState('time-desc')
  const visibleBooks = books.filter((book) => `${book.title}\n${book.filename}`.toLocaleLowerCase().includes(bookQuery.trim().toLocaleLowerCase())).map((book) => ({ ...book, publicationDate: bookPublicationDate(book) })).sort((a, b) => {
    const [field, direction] = bookSort.split('-')
    if (field === 'time' && (!a.publicationDate || !b.publicationDate)) {
      return Number(!a.publicationDate) - Number(!b.publicationDate) || a.id.localeCompare(b.id)
    }
    const comparison = field === 'name' ? a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) : field === 'size' ? a.size - b.size : (a.publicationDate ?? '').localeCompare(b.publicationDate ?? '')
    return (direction === 'desc' ? -comparison : comparison) || a.id.localeCompare(b.id)
  })
  const [booksError, setBooksError] = useState('')
  const [chatOpen, setChatOpen] = useStackPanel('library-chat', false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [sessionId, setSessionId] = useState('')
  const submitting = useRef(false)
  const [jobAttempt, setJobAttempt] = useState(0)
  const [jobError, setJobError] = useState('')
  const [activeJobId, setActiveJobId] = useState('')
  const initializedAttempt = useRef<number | null>(null)
  const hydrated = useRef(false)
  const composer = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const chatTrigger = useRef<HTMLButtonElement>(null)
  const chatDialog = useRef<HTMLElement>(null)
  const chatWasOpen = useRef(false)

  useEffect(() => {
    if (initializedAttempt.current === attempt) return
    const controller = new AbortController()
    setConnection('loading')
    wikiApi.conversations(controller.signal).then(async (items) => {
      if (controller.signal.aborted) return
      // Histories are scoped and owner-checked by the platform API.
      const conversations = items.filter(item => item.scopeId === libraryScopeId)
      if (conversations.length) {
        setThreads(conversations)
        if (!hydrated.current) {
          const active = conversations[0]
          const messages = await wikiApi.conversation(active.id, controller.signal)
          if (!controller.signal.aborted) {
            setSessionId(active.id)
            setTurns(messagesToTurns(messages))
          }
        }
      }
      if (controller.signal.aborted) return
      hydrated.current = true
      initializedAttempt.current = attempt
      setConnection('ready')
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      setConnection('error')
      setConnectionError(error instanceof Error ? error.message : '知识库连接失败')
    })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    if (!sessionId) return
    return startLibrarySummaryPoll({
      startedAt: Date.now(),
      load: async signal => {
        const jobs = await wikiApi.jobs({ conversationId: sessionId }, signal)
        const messages = await wikiApi.conversation(sessionId, signal)
        return { status: jobs.some(isActiveAiJob) ? 'pending' : 'ready', jobs, messages }
      },
      onResult: ({ jobs, messages }) => {
        const running = jobs.some(isActiveAiJob)
        setActiveJobId(jobs.find(isActiveAiJob)?.id || '')
        const restored = messagesToTurns(messages)
        if (restored.length && restored[restored.length - 1].state !== 'done') {
          if (running) restored[restored.length - 1] = { ...restored[restored.length - 1], state: 'loading', error: undefined }
          else if (jobs[0]?.status === 'cancelled') restored[restored.length - 1] = { ...restored[restored.length - 1], state: 'stopped', error: undefined }
        }
        if (!submitting.current) { setTurns(restored); setBusy(running) }
        setStatus(running ? '正在后台生成回答，离开页面后仍会继续。' : '')
        setJobError(jobs[0]?.status === 'failed' ? '最近的回答生成失败，请重新提问。' : '')
      },
      onError: failure => { setBusy(false); setJobError(`${failure.message}，后台任务仍会继续，可刷新状态。`) },
      onLimit: () => { setBusy(false); setJobError('自动刷新已暂停，后台任务仍会继续。请刷新状态查看结果。') },
    })
  }, [sessionId, jobAttempt])
  useEffect(() => {
    if (!chatOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setChatOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const focusable = chatDialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')
      if (!focusable?.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [chatOpen, setChatOpen])
  useEffect(() => {
    if (chatOpen && connection === 'ready') composer.current?.focus()
    else if (chatOpen) chatDialog.current?.querySelector<HTMLElement>('button')?.focus()
  }, [chatOpen, connection])
  useEffect(() => {
    if (!chatOpen && chatWasOpen.current) chatTrigger.current?.focus()
    chatWasOpen.current = chatOpen
  }, [chatOpen])
  const loadBooks = useCallback(async (signal: AbortSignal) => {
    const response = await fetch('/api/v1/library/books', { credentials: 'include', signal })
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || '法规书架暂时无法加载')
    const items = await response.json() as LibraryBook[]
    if (signal.aborted) return
    setBooks(items)
    setBooksError('')
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => { void loadBooks(controller.signal).catch((error: unknown) => { if (!controller.signal.aborted) setBooksError(error instanceof Error ? error.message : '法规书架暂时无法加载') }) }, 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [loadBooks])
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight }, [turns, status])

  async function openThread(id: string) {
    if (busy || id === sessionId) return
    try {
      const messages = await wikiApi.conversation(id)
      setSessionId(id); setTurns(messagesToTurns(messages)); setQuestion('')
    } catch (error) { setConnectionError(error instanceof Error ? error.message : '无法读取历史对话'); setConnection('error') }
  }

  function newThread() {
    if (busy) return
    setSessionId(''); setTurns([]); setQuestion(''); setHistoryOpen(false)
    window.setTimeout(() => composer.current?.focus(), 0)
  }

  async function send() {
    const message = question.trim()
    if (!message || busy || submitting.current || connection !== 'ready') return
    const id = createClientId()
    submitting.current = true
    setQuestion(''); setBusy(true); setJobError(''); setStatus('正在提交后台任务…')
    setTurns(previous => [...previous, { id, question: message, answer: '', references: [], state: 'loading' }])
    try {
      const conversationId = sessionId || await wikiApi.createConversation(libraryScopeId)
      if (!conversationId) throw new Error('知识库未返回可用会话。')
      setActiveJobId(await wikiApi.submitMessageJob(conversationId, message, id))
      if (!sessionId) setThreads(previous => [{ id: conversationId, scopeId: libraryScopeId, title: message.slice(0, 80) }, ...previous])
      setSessionId(conversationId)
      setStatus('正在后台生成回答，离开页面后仍会继续。')
    } catch (error) {
      setTurns(previous => previous.map(turn => turn.id === id ? { ...turn, state: 'error', error: error instanceof Error ? error.message : '任务提交失败，请重试。' } : turn))
      setQuestion(message)
      setBusy(false)
    } finally {
      submitting.current = false
      setJobAttempt(value => value + 1)
    }
  }

  return <div className="library-chat-shell">{chatOpen && createPortal(<section ref={chatDialog} className="library-chat-modal" role="dialog" aria-modal="true" aria-label="法规知识库问答"><div className="library-chat-modal__panel"><section className="library-simple-chat" aria-label="法规图书馆聊天">
    <header><BookOpen size={20} /><div><h2>法规知识库问答</h2><p>在已处理的法规知识库中提问</p></div><div className="library-header-actions"><button type="button" className="library-chat-close" onClick={() => setChatOpen(false)}>返回书架</button><div className="library-history-menu"><button className="library-new-thread" onClick={() => setHistoryOpen((value) => !value)} disabled={busy} aria-label="历史对话" title="历史对话" aria-expanded={historyOpen}><History size={18} /></button>{historyOpen && <nav aria-label="历史对话列表">{threads.length ? threads.map((thread) => <button key={thread.id} className={thread.id === sessionId ? 'active' : ''} onClick={() => { void openThread(thread.id); setHistoryOpen(false) }} disabled={busy}>{thread.title || '未命名对话'}</button>) : <p>还没有历史对话</p>}</nav>}</div><button className="library-new-thread" onClick={newThread} disabled={busy || connection !== 'ready'} aria-label="新建对话" title="新建对话"><Plus size={18} /></button></div></header>
    {connection === 'error' ? <div className="library-error" role="alert"><strong>暂时无法连接知识库</strong><p>{connectionError}</p><button onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={14} />重新连接</button></div> : <>
      <div className="library-simple-log" ref={log}>
        {!turns.length && <div className="library-simple-empty"><BookOpen size={34} /><h3>有什么法规问题想了解？</h3><p>直接输入问题，系统会基于当前唯一的知识库回答。</p></div>}
        {turns.map((turn) => <article className="library-turn" key={turn.id}><div className="library-question"><span>你问</span><p>{turn.question}</p></div><div className="library-answer"><span className="library-answer-label">图书馆回答</span>{turn.answer && <LibraryMarkdown content={turn.answer} references={turn.references} />}{turn.state === 'loading' && <p className="library-generating" role="status">{status || '正在准备回答…'}</p>}{turn.state === 'stopped' && <p className="library-muted">已停止生成。</p>}{turn.state === 'error' && <p className="library-error" role="alert">{turn.error}</p>}</div></article>)}
      </div>
      {jobError && <p className="library-error" role="alert">{jobError}<button type="button" onClick={() => setJobAttempt(value => value + 1)}>刷新状态</button></p>}
      <form className="library-composer" onSubmit={(event) => { event.preventDefault(); void send() }}><label className="library-sr-only" htmlFor="library-question">向法规图书馆提问</label><textarea id="library-question" ref={composer} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={connection === 'loading' ? '正在连接知识库…' : '输入法规问题…'} rows={2} maxLength={12000} disabled={connection !== 'ready'} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} /><div><span>Enter 发送 · Shift + Enter 换行</span>{busy ? <button type="button" disabled={!activeJobId} onClick={() => { void wikiApi.cancelJob(activeJobId).then(() => setJobAttempt(value => value + 1)).catch(failure => setJobError(failure instanceof Error ? failure.message : '取消失败')) }}><CircleStop size={17} />停止生成</button> : <button type="submit" disabled={!question.trim() || connection !== 'ready'}><ArrowUp size={18} />发送</button>}</div></form>
    </>}
  </section></div></section>, document.body)}
    <section className="library-regulation-shelf" aria-labelledby="library-shelf-title">
      <div className="library-regulation-shelf__panel">
        <header className="library-regulation-shelf__heading">
          <div className="library-shelf-title">
            <span className="library-shelf-title__icon"><BookOpen size={22} /></span>
            <div><p>法规书架 · {books.length} 份资料</p><h3 id="library-shelf-title">法规书架</h3><small>选择一本法规，在新窗口阅读</small></div>
          </div>
          <div className="library-shelf-actions"><button ref={chatTrigger} type="button" className="library-ai-query" onClick={() => setChatOpen(true)}><Sparkles size={16} />AI 查询</button></div>
        </header>
        <p className="library-shelf-description">AI 查询会在全部已处理法规资料中检索并回答问题。</p>
        <div className="library-shelf-tools">
          <label>名称检索<input type="search" value={bookQuery} onChange={(event) => setBookQuery(event.target.value)} placeholder="搜索法规名称或文件名" /></label>
          <label>排序方式<SelectField ariaLabel="排序方式" value={bookSort} onChange={setBookSort} options={[{ value: 'time-desc', label: '发布时间：最新优先' }, { value: 'time-asc', label: '发布时间：最早优先' }, { value: 'name-asc', label: '名称：升序' }, { value: 'name-desc', label: '名称：降序' }, { value: 'size-desc', label: '大小：从大到小' }, { value: 'size-asc', label: '大小：从小到大' }]} /></label>
          <span role="status">共 {visibleBooks.length} 份资料</span>
        </div>
        {booksError ? <p className="library-regulation-shelf__notice" role="alert">{booksError}</p> : visibleBooks.length ? (
          <div className="library-regulation-shelf__grid">{visibleBooks.map((book) => (
            <article className="library-regulation-card glass-card" key={book.id}>
              <a className="library-book-card" href={routeHash({ page: 'qa', bookId: book.id })} aria-label={`阅读 ${book.title}`} onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                navigate({ page: 'qa', bookId: book.id })
              }}>
                <span className={`library-book-cover ${book.content_type === 'application/pdf' ? 'is-pdf' : 'is-docx'}`} aria-hidden="true"><b>{book.content_type === 'application/pdf' ? 'PDF' : 'DOCX'}</b></span>
                <span className="library-book-card__content"><strong>{book.title}</strong><small>{book.filename}</small><em>{bookSize(book.size)} · 发布于 {book.publicationDate ? <time className="ui-date" dateTime={book.publicationDate}>{book.publicationDate}</time> : <span>日期未知</span>}</em><i>打开阅读 <span aria-hidden="true">→</span></i></span>
              </a>
            </article>
          ))}</div>
        ) : <p className="library-regulation-shelf__notice">{bookQuery.trim() ? '没有匹配的资料，请尝试其他名称。' : '书架暂时没有可阅读的法规资料。'}</p>}
      </div>
    </section>
  </div>
}
