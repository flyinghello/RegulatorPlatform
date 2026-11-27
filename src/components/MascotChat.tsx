import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bot, GripHorizontal, Send, Trash2, X } from 'lucide-react'

import { LibraryMarkdown } from './library/LibraryMarkdown'

type Message = { role: 'user' | 'assistant'; content: string }
type ChatResult = { content?: string; detail?: string }
type PanelBounds = { left: number; top: number; width: number; height: number }
type ViewportBounds = { left: number; top: number; width: number; height: number }

const MIN_WIDTH = 300
const MIN_HEIGHT = 360
const VIEWPORT_GAP = 12

function getViewportBounds(): ViewportBounds {
  const viewport = window.visualViewport
  return viewport
    ? { left: viewport.offsetLeft, top: viewport.offsetTop, width: viewport.width, height: viewport.height }
    : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
}

function constrainPanel(bounds: PanelBounds, viewport = getViewportBounds()): PanelBounds {
  const maxWidth = Math.max(1, viewport.width - VIEWPORT_GAP * 2)
  const maxHeight = Math.max(1, viewport.height - VIEWPORT_GAP * 2)
  const width = Math.min(Math.max(Math.min(MIN_WIDTH, maxWidth), bounds.width), maxWidth)
  const height = Math.min(Math.max(Math.min(MIN_HEIGHT, maxHeight), bounds.height), maxHeight)
  const horizontalGap = Math.min(VIEWPORT_GAP, Math.floor((viewport.width - width) / 2))
  const verticalGap = Math.min(VIEWPORT_GAP, Math.floor((viewport.height - height) / 2))
  return {
    width,
    height,
    left: Math.min(Math.max(viewport.left + horizontalGap, bounds.left), viewport.left + viewport.width - width - horizontalGap),
    top: Math.min(Math.max(viewport.top + verticalGap, bounds.top), viewport.top + viewport.height - height - verticalGap),
  }
}

export default function MascotChat({ page, onClose, returnFocus }: { page: 'home' | 'live' | 'player' | 'explain' | 'qa' | 'quest' | 'analytics' | 'growth'; onClose: () => void; returnFocus: () => void }) {
  const [messages, setMessages] = useState<Message[]>([])
  const [question, setQuestion] = useState('')
  const [historyLoading, setHistoryLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const dialog = useRef<HTMLElement>(null)
  const interaction = useRef<{ mode: 'drag' | 'resize'; startX: number; startY: number; bounds: PanelBounds } | null>(null)
  const [panelBounds, setPanelBounds] = useState<PanelBounds | null>(null)
  const [, setViewportRevision] = useState(0)

  useLayoutEffect(() => {
    const rect = dialog.current?.getBoundingClientRect()
    if (rect) setPanelBounds({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })
  }, [])

  const focusComposer = () => {
    // State updates re-enable the textarea after a request. Focusing on the
    // next frame keeps the cursor in the composer for both mouse and keyboard
    // submissions instead of leaving it on the send button.
    window.requestAnimationFrame(() => composer.current?.focus())
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => composer.current?.focus())
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      controller.current?.abort()
      onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { window.cancelAnimationFrame(frame); document.removeEventListener('keydown', onKeyDown); controller.current?.abort(); returnFocus() }
  }, [onClose, returnFocus])

  useEffect(() => {
    const request = new AbortController()
    void fetch('/api/v1/assistant/history', { credentials: 'include', signal: request.signal })
      .then(async response => {
        const data = await response.json().catch(() => null) as { messages?: Message[]; detail?: string } | null
        if (!response.ok) throw new Error(data?.detail || '无法读取对话记录。')
        setMessages(data?.messages || [])
      })
      .catch(failure => {
        if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(failure instanceof Error ? failure.message : '无法读取对话记录。')
      })
      .finally(() => setHistoryLoading(false))
    return () => request.abort()
  }, [])

  useEffect(() => {
    let frame = 0
    const refreshViewport = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => setViewportRevision(revision => revision + 1))
    }
    const viewport = window.visualViewport
    window.addEventListener('resize', refreshViewport)
    viewport?.addEventListener('resize', refreshViewport)
    viewport?.addEventListener('scroll', refreshViewport)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', refreshViewport)
      viewport?.removeEventListener('resize', refreshViewport)
      viewport?.removeEventListener('scroll', refreshViewport)
    }
  }, [])

  function beginInteraction(event: React.PointerEvent<HTMLElement>, mode: 'drag' | 'resize') {
    if (mode === 'drag' && (event.target as HTMLElement).closest('button')) return
    const rect = dialog.current?.getBoundingClientRect()
    const bounds = panelBounds ?? (rect ? constrainPanel({ left: rect.left, top: rect.top, width: rect.width, height: rect.height }) : null)
    if (!bounds) return
    event.preventDefault()
    interaction.current = { mode, startX: event.clientX, startY: event.clientY, bounds }
    setPanelBounds(bounds)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function updateInteraction(event: React.PointerEvent<HTMLElement>) {
    const current = interaction.current
    if (!current) return
    const deltaX = event.clientX - current.startX
    const deltaY = event.clientY - current.startY
    setPanelBounds(constrainPanel(current.mode === 'drag'
      ? { ...current.bounds, left: current.bounds.left + deltaX, top: current.bounds.top + deltaY }
      : { ...current.bounds, width: current.bounds.width + deltaX, height: current.bounds.height + deltaY }))
  }

  function endInteraction(event: React.PointerEvent<HTMLElement>) {
    interaction.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function resizeWithKeyboard(event: React.KeyboardEvent<HTMLButtonElement>) {
    const rect = dialog.current?.getBoundingClientRect()
    const bounds = panelBounds ?? (rect ? constrainPanel({ left: rect.left, top: rect.top, width: rect.width, height: rect.height }) : null)
    if (!bounds) return
    const step = event.shiftKey ? 48 : 24
    const widthDelta = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0
    const heightDelta = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0
    if (!widthDelta && !heightDelta) return
    event.preventDefault()
    setPanelBounds(constrainPanel({ ...bounds, width: bounds.width + widthDelta, height: bounds.height + heightDelta }))
  }

  async function clearConversation() {
    if (busy || historyLoading) return
    controller.current?.abort()
    setError('')
    try {
      const response = await fetch('/api/v1/assistant/history', { method: 'DELETE', credentials: 'include' })
      if (!response.ok) throw new Error('清空对话失败，请稍后重试。')
      setMessages([])
      composer.current?.focus()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '清空对话失败，请稍后重试。')
    }
  }

  async function send() {
    const content = question.trim()
    if (!content || busy || historyLoading) return
    const next = [...messages, { role: 'user' as const, content }]
    const request = new AbortController()
    controller.current = request
    setMessages(next); setQuestion(''); setError(''); setBusy(true)
    try {
      const response = await fetch('/api/v1/assistant/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: content, page }), signal: request.signal })
      const data = await response.json().catch(() => null) as ChatResult | null
      if (!response.ok) throw new Error(data?.detail || '学习助手暂时无法回答，请稍后重试。')
      if (!data?.content?.trim()) throw new Error('学习助手未返回有效回答，请稍后重试。')
      setMessages(previous => [...previous, { role: 'assistant', content: data.content!.trim() }])
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) {
        setMessages(previous => previous.slice(0, -1))
        setQuestion(content)
        setError(failure instanceof Error ? failure.message : '学习助手暂时无法回答，请稍后重试。')
      }
    } finally {
      if (controller.current === request) {
        controller.current = null
        setBusy(false)
        focusComposer()
      }
    }
  }

  const visibleBounds = panelBounds ? constrainPanel(panelBounds) : null

  return createPortal(<section ref={dialog} className="mascot-chat" role="dialog" aria-labelledby="mascot-chat-title" style={visibleBounds ? { left: visibleBounds.left, top: visibleBounds.top, width: visibleBounds.width, height: visibleBounds.height, right: 'auto', bottom: 'auto' } : undefined}>
    <header onPointerDown={(event) => beginInteraction(event, 'drag')} onPointerMove={updateInteraction} onPointerUp={endInteraction} onPointerCancel={endInteraction}>
      <div className="mascot-chat__drag-handle"><GripHorizontal size={16} aria-hidden="true" /><div><span><Bot size={15} />平台学习助手</span><h2 id="mascot-chat-title">我能帮你找到学习路径</h2></div></div>
      <div><button type="button" onClick={() => void clearConversation()} disabled={busy || historyLoading || !messages.length} aria-label="清空对话" title="清空对话"><Trash2 size={17} /></button><button type="button" onClick={onClose} aria-label="关闭学习助手"><X size={18} /></button></div>
    </header>
    <div className="mascot-chat__messages" aria-live="polite">
      {historyLoading && <p className="mascot-chat__empty" role="status">正在读取对话…</p>}
      {!historyLoading && !messages.length && <div className="mascot-chat__welcome"><strong>从这里开始</strong><p>我可以介绍平台功能、帮你找到课程与法规资料，并解释学习记录。</p><div>{['如何预约直播？', '法规书架怎么用？', '在哪里查看学习记录？'].map(example => <button key={example} type="button" onClick={() => { setQuestion(example); composer.current?.focus() }}>{example}</button>)}</div></div>}
      {messages.map((message, index) => <div key={`${message.role}-${index}`} className={`mascot-chat__message is-${message.role}`}>
        {message.role === 'assistant' ? <LibraryMarkdown content={message.content} localFilesOnly /> : message.content}
      </div>)}
      {busy && <p className="mascot-chat__message is-assistant" role="status">正在整理平台信息…</p>}
      {error && <p className="mascot-chat__error" role="alert">{error}</p>}
    </div>
    <form onSubmit={(event) => { event.preventDefault(); void send() }}><label className="assistant-controls" htmlFor="mascot-question">向学习助手提问</label><textarea id="mascot-question" ref={composer} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="可咨询平台使用、临床研究或 GCP 基础问题…" rows={2} maxLength={600} disabled={busy || historyLoading} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} /><div><small>平台使用与临床研究学习助手</small><button type="submit" disabled={busy || historyLoading || !question.trim()} aria-label="发送问题"><Send size={17} />发送</button></div></form>
    <p className="mascot-chat__disclaimer">单次回答最多 400 字 · AI 回答仅供平台使用参考</p>
    <button type="button" className="mascot-chat__resize-handle" aria-label="调整聊天窗口大小" title="拖动以调整大小" onPointerDown={(event) => beginInteraction(event, 'resize')} onPointerMove={updateInteraction} onPointerUp={endInteraction} onPointerCancel={endInteraction} onKeyDown={resizeWithKeyboard} />
  </section>, document.body)
}
