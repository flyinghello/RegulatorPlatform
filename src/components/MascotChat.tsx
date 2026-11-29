import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bot, GripHorizontal, Mic, Send, Square, Trash2, X } from 'lucide-react'

import { LibraryMarkdown } from './library/LibraryMarkdown'

type Message = { role: 'user' | 'assistant'; content: string }
type ChatResult = { content?: string; detail?: string }
type PanelBounds = { left: number; top: number; width: number; height: number }
type ViewportBounds = { left: number; top: number; width: number; height: number }
const MIN_WIDTH = 300
const MIN_HEIGHT = 360
const VIEWPORT_GAP = 12
const SPEECH_SAMPLE_RATE = 16000

async function toWav16k(blob: Blob): Promise<Blob> {
  const decodedBy = new AudioContext()
  try {
    const decoded = await decodedBy.decodeAudioData(await blob.arrayBuffer())
    const frameCount = Math.max(1, Math.ceil(decoded.duration * SPEECH_SAMPLE_RATE))
    const offline = new OfflineAudioContext(1, frameCount, SPEECH_SAMPLE_RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    const rendered = await offline.startRendering()
    const samples = rendered.getChannelData(0)
    const wav = new ArrayBuffer(44 + samples.length * 2)
    const view = new DataView(wav)
    const write = (offset: number, value: string) => Array.from(value).forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
    write(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); write(8, 'WAVE')
    write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, SPEECH_SAMPLE_RATE, true); view.setUint32(28, SPEECH_SAMPLE_RATE * 2, true)
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, samples.length * 2, true)
    for (let index = 0; index < samples.length; index++) {
      const sample = Math.max(-1, Math.min(1, samples[index]))
      view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
    }
    return new Blob([wav], { type: 'audio/wav' })
  } finally {
    await decodedBy.close()
  }
}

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
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const dialog = useRef<HTMLElement>(null)
  const interaction = useRef<{ mode: 'drag' | 'resize'; startX: number; startY: number; bounds: PanelBounds } | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const mediaStream = useRef<MediaStream | null>(null)
  const audioChunks = useRef<Blob[]>([])
  const shouldTranscribe = useRef(false)
  const recordingTimer = useRef<number | null>(null)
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
    return () => { window.cancelAnimationFrame(frame); document.removeEventListener('keydown', onKeyDown); controller.current?.abort(); shouldTranscribe.current = false; if (recordingTimer.current) window.clearTimeout(recordingTimer.current); if (recorder.current?.state === 'recording') recorder.current.stop(); mediaStream.current?.getTracks().forEach(track => track.stop()); returnFocus() }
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
    if (recorder.current?.state === 'recording') stopVoiceRecording()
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

  function stopVoiceRecording() {
    const activeRecorder = recorder.current
    if (!activeRecorder || activeRecorder.state !== 'recording') return
    shouldTranscribe.current = true
    if (recordingTimer.current) window.clearTimeout(recordingTimer.current)
    activeRecorder.stop()
    setRecording(false)
  }

  async function transcribeSpeech(blob: Blob) {
    setTranscribing(true)
    setError('')
    try {
      const wav = await toWav16k(blob)
      if (wav.size > 4 * 1024 * 1024) throw new Error('语音片段过长，请缩短后重试。')
      const response = await fetch('/api/v1/assistant/speech', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'audio/wav' }, body: wav })
      const data = await response.json().catch(() => null) as { text?: string; detail?: string } | null
      if (!response.ok) throw new Error(data?.detail || '语音识别失败，请稍后重试。')
      if (!data?.text?.trim()) throw new Error('没有识别到语音内容，请再说一次。')
      setQuestion(previous => [previous.trim(), data.text!.trim()].filter(Boolean).join(' '))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '语音识别失败，请检查网络和麦克风后重试。')
    } finally {
      setTranscribing(false)
      focusComposer()
    }
  }

  async function startVoiceRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('当前浏览器无法录音，请使用新版 Chrome 或 Edge。')
      return
    }
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
      mediaStream.current = stream
      audioChunks.current = []
      shouldTranscribe.current = false
      const instance = new MediaRecorder(stream)
      recorder.current = instance
      instance.ondataavailable = event => { if (event.data.size) audioChunks.current.push(event.data) }
      instance.onstop = () => {
        stream.getTracks().forEach(track => track.stop())
        mediaStream.current = null
        recorder.current = null
        if (shouldTranscribe.current) void transcribeSpeech(new Blob(audioChunks.current, { type: instance.mimeType || 'audio/webm' }))
      }
      instance.start()
      setRecording(true)
      recordingTimer.current = window.setTimeout(() => stopVoiceRecording(), 60_000)
    } catch (failure) {
      mediaStream.current?.getTracks().forEach(track => track.stop())
      mediaStream.current = null
      setError(failure instanceof DOMException && failure.name === 'NotAllowedError'
        ? '麦克风权限未开启，请在浏览器地址栏允许使用麦克风。'
        : '无法启动麦克风，请检查设备后重试。')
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
    <form onSubmit={(event) => { event.preventDefault(); void send() }}><label className="assistant-controls" htmlFor="mascot-question">向学习助手提问</label><textarea id="mascot-question" ref={composer} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={transcribing ? '正在调用火山引擎识别…' : recording ? '正在录音，最长 60 秒；说完后再点一次语音输入…' : '可咨询平台使用、临床研究或 GCP 基础问题…'} rows={2} maxLength={600} disabled={busy || historyLoading || recording || transcribing} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} /><div><small>平台使用与临床研究学习助手</small><div className="mascot-chat__composer-actions"><button type="button" className={recording ? 'is-listening' : 'is-mode-toggle'} onClick={() => { if (recording) stopVoiceRecording(); else void startVoiceRecording() }} disabled={busy || historyLoading || transcribing} aria-pressed={recording} aria-label={recording ? '停止录音并识别' : '火山引擎语音输入'} title={recording ? '停止录音并识别' : '火山引擎语音输入'}>{recording ? <Square size={15} /> : <Mic size={17} />}{transcribing ? '识别中…' : recording ? '停止并识别' : '语音输入'}</button><button type="submit" disabled={busy || historyLoading || recording || transcribing || !question.trim()} aria-label="发送问题"><Send size={17} />发送</button></div></div></form>
    <p className="mascot-chat__disclaimer">单次回答最多 400 字 · AI 回答仅供平台使用参考</p>
    <button type="button" className="mascot-chat__resize-handle" aria-label="调整聊天窗口大小" title="拖动以调整大小" onPointerDown={(event) => beginInteraction(event, 'resize')} onPointerMove={updateInteraction} onPointerUp={endInteraction} onPointerCancel={endInteraction} onKeyDown={resizeWithKeyboard} />
  </section>, document.body)
}
