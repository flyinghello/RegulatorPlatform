import { useEffect, useRef, useState } from 'react'
import { LibraryEvidence } from './LibraryEvidence'
import { isActiveAiJob, wikiApi } from '../../lib/wiki-api'
import { createClientId } from '../../lib/client-id'
import { startLibrarySummaryPoll } from './library-summary-poll'
import type { LibraryEvidenceFields } from './library-evidence'

type BookOption = { id: string; title: string }
type ChatMessage = LibraryEvidenceFields & { id: number; role: 'user' | 'assistant'; content: string; feedback: 'satisfied' | 'unsatisfied' | null; pending?: boolean }
type ChatHistory = { messages: ChatMessage[]; max_related_books: number }

const suggestions = ['这份法规的适用范围是什么？', '本篇有哪些核心要求？', '实际执行时应注意什么？']

async function readResponse<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string } | null
    throw new Error(body?.detail || fallback)
  }
  return response.json() as Promise<T>
}

export function LibraryBookChat({ bookId }: { bookId: string }) {
  return <LibraryBookChatSession key={bookId} bookId={bookId} />
}

function LibraryBookChatSession({ bookId }: { bookId: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [question, setQuestion] = useState('')
  const [selected, setSelected] = useState<BookOption[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerQuery, setPickerQuery] = useState('')
  const [options, setOptions] = useState<BookOption[]>([])
  const [maxRelated, setMaxRelated] = useState(10)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [thinking, setThinking] = useState('')
  const [feedbackPending, setFeedbackPending] = useState<number | null>(null)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  const [jobAttempt, setJobAttempt] = useState(0)
  const [activeJobId, setActiveJobId] = useState('')
  const temporaryId = useRef(0)
  const conversation = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const base = `/api/v1/library/books/${encodeURIComponent(bookId)}/chat`

  useEffect(() => {
    if (followLatest.current && conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight
  }, [messages])

  useEffect(() => {
    const stop = startLibrarySummaryPoll({
      startedAt: Date.now(),
      load: async signal => {
        const jobs = (await wikiApi.jobs({ bookId }, signal)).filter(job => job.kind === 'library_book_chat')
        const history = await fetch(base, { credentials: 'include', signal }).then(response => readResponse<ChatHistory>(response, '无法读取问答记录'))
        return { status: jobs.some(isActiveAiJob) ? 'pending' : 'ready', jobs, history }
      },
      onResult: ({ jobs, history }) => {
        if (active.current) return
        const running = jobs.find(isActiveAiJob)
        setMessages(running ? [...history.messages, { id: -1, role: 'assistant', content: '', feedback: null, pending: true }] : history.messages)
        setMaxRelated(history.max_related_books)
        setActiveJobId(running?.id || '')
        setBusy(Boolean(running))
        setThinking(running ? '正在后台分析，离开页面后仍会继续。' : '')
        if (jobs[0]?.status === 'failed') setError('上次分析未完成，请重新提问。')
        if (jobs[0]?.status === 'cancelled') setError('已停止分析。')
        setLoading(false)
      },
      onError: failure => { setLoading(false); setBusy(false); setError(`${failure.message}，请刷新状态。后台任务仍会继续。`) },
      onLimit: () => { setBusy(false); setError('自动刷新已暂停，后台任务仍会继续，请刷新状态查看结果。') },
    })
    return () => { stop(); active.current?.abort(); active.current = null }
  }, [base, bookId, jobAttempt])

  useEffect(() => {
    if (!pickerOpen) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: pickerQuery, exclude: bookId })
      void fetch(`/api/v1/library/book-options?${params}`, { credentials: 'include', signal: controller.signal })
        .then(response => readResponse<{ items: BookOption[]; max_related_books: number }>(response, '无法查找法规文件'))
        .then(data => { if (!controller.signal.aborted) { setOptions(data.items); setMaxRelated(data.max_related_books) } })
        .catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '无法查找法规文件') })
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [bookId, pickerOpen, pickerQuery])

  function updateQuestion(value: string) {
    setQuestion(value)
    const mention = /(?:^|\s)@([^\s@]*)$/.exec(value)
    if (mention) { setPickerQuery(mention[1]); setPickerOpen(true) }
    else setPickerOpen(false)
  }

  function addBook(option: BookOption) {
    if (selected.length >= maxRelated || selected.some(item => item.id === option.id)) return
    setSelected(previous => [...previous, option])
    setQuestion(previous => previous.replace(/(?:^|\s)@[^\s@]*$/, '').trimEnd())
    setPickerOpen(false)
    setPickerQuery('')
  }

  async function ask(value = question) {
    const message = value.trim()
    if (!message || busy || active.current) return
    const controller = new AbortController()
    temporaryId.current -= 2
    const temporaryQuestion = temporaryId.current
    const temporaryAnswer = temporaryQuestion - 1
    active.current = controller
    setBusy(true)
    setThinking('正在连接 AI…')
    setError('')
    setQuestion('')
    followLatest.current = true
    setMessages(previous => [...previous,
      { id: temporaryQuestion, role: 'user', content: message, feedback: null },
      { id: temporaryAnswer, role: 'assistant', content: '', feedback: null, pending: true }])
    try {
      const jobId = await wikiApi.submitBookChatJob(bookId, message, selected.map(item => item.id), createClientId())
      if (controller.signal.aborted) return
      setActiveJobId(jobId)
      setThinking('正在后台分析，离开页面后仍会继续。')
    } catch (failure) {
      if (active.current !== controller) return
      setMessages(previous => previous.filter(item => item.id !== temporaryQuestion && item.id !== temporaryAnswer))
      setQuestion(message)
      setError(failure instanceof Error ? failure.message : '法规问答提交失败')
    } finally {
      if (active.current === controller) {
        active.current = null
        setJobAttempt(value => value + 1)
      }
    }
  }

  async function giveFeedback(id: number, rating: 'satisfied' | 'unsatisfied') {
    if (feedbackPending !== null) return
    setFeedbackPending(id)
    try {
      await readResponse<{ rating: string }>(await fetch(`${base}/${id}/feedback`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating }),
      }), '反馈保存失败')
      setMessages(previous => previous.map(item => item.id === id ? { ...item, feedback: rating } : item))
    } catch (failure) { setError(failure instanceof Error ? failure.message : '反馈保存失败') }
    finally { setFeedbackPending(null) }
  }

  return <section className="library-book-chat" aria-label="针对法规文件提问">
    {loading ? <p role="status">正在读取问答记录…</p> : <>
      <div className="library-book-chat__conversation" ref={conversation} onScroll={event => {
        const element = event.currentTarget
        followLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 72
      }}>
        {!messages.length && <div className="library-book-chat__suggestions"><p>可以从这些问题开始：</p>{suggestions.map(item => <button key={item} type="button" disabled={busy} onClick={() => void ask(item)}>{item}</button>)}</div>}
        <div className="library-book-chat__messages" role="log" aria-live={busy ? 'off' : 'polite'}>{messages.map(item => <div className={`library-book-chat__message is-${item.role}`} key={item.id}>
          <div className="library-book-chat__bubble">
            <strong>{item.role === 'user' ? '你' : 'AI 回答'}</strong>
            {item.pending && !item.content ? <div className="library-book-chat__thinking" role="status"><span className="library-book-chat__thinking-dots" aria-hidden="true"><i /><i /><i /></span><span><b>正在分析</b><small>{thinking || '正在生成回答…'}</small></span></div>
              : item.role === 'assistant' && item.pending ? <p className="library-book-chat__streaming">{item.content}</p>
                : item.role === 'assistant' ? <LibraryEvidence content={item.content} sources={item.sources} coverage={item.coverage} sourceScope={item.source_scope} /> : <p>{item.content}</p>}
            {item.role === 'assistant' && !item.pending && <div className="library-book-chat__feedback">{item.feedback ? <span>已反馈：{item.feedback === 'satisfied' ? '满意' : '不满意'}</span> : <><span>这条回答有帮助吗？</span><button type="button" disabled={feedbackPending !== null} onClick={() => void giveFeedback(item.id, 'satisfied')}>满意</button><button type="button" disabled={feedbackPending !== null} onClick={() => void giveFeedback(item.id, 'unsatisfied')}>不满意</button></>}</div>}
          </div>
        </div>)}</div>
      </div>
      <div className="library-book-chat__selected">{selected.map(item => <span key={item.id}>{item.title}<button type="button" aria-label={`移除 ${item.title}`} onClick={() => setSelected(previous => previous.filter(book => book.id !== item.id))}>×</button></span>)}</div>
      {pickerOpen && <div className="library-book-chat__picker"><label>查找其他法规<input autoFocus type="search" value={pickerQuery} onChange={event => setPickerQuery(event.target.value)} placeholder="输入法规名称" /></label><div>{options.filter(item => !selected.some(book => book.id === item.id)).map(item => <button key={item.id} type="button" disabled={selected.length >= maxRelated} onClick={() => addBook(item)}>{item.title}</button>)}{!options.length && <p>没有匹配的已发布文件</p>}</div><button type="button" onClick={() => setPickerOpen(false)}>关闭选择</button></div>}
      <form onSubmit={event => { event.preventDefault(); void ask() }} aria-busy={busy}>
        <label htmlFor="library-book-question">向当前法规提问</label>
        <textarea id="library-book-question" value={question} maxLength={1000} rows={3} disabled={busy} onChange={event => updateQuestion(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask() } }} placeholder="输入问题，使用 @ 添加其他文件" />
        <div className="library-book-chat__actions"><button type="button" disabled={busy || selected.length >= maxRelated} onClick={() => { setPickerQuery(''); setPickerOpen(true) }}>@ 添加文件（{selected.length}/{maxRelated}）</button>{busy ? <button type="button" disabled={!activeJobId} onClick={event => {
          // Abort completion can change this node into the send button before the click's default action.
          event.preventDefault()
          if (activeJobId) void wikiApi.cancelJob(activeJobId).then(() => setJobAttempt(value => value + 1)).catch(failure => setError(failure instanceof Error ? failure.message : '取消失败'))
        }}>停止</button> : <button type="submit" disabled={!question.trim()}>发送</button>}</div>
      </form>
      {error && <p className="library-book-chat__error" role="alert">{error} <button type="button" onClick={() => { setError(''); setJobAttempt(value => value + 1) }}>刷新状态</button></p>}
    </>}
  </section>
}
