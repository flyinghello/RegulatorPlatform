import { useEffect, useRef, useState, type RefObject } from 'react'
import { SelectField } from './ui/SelectField'
import { AdminRowActions } from './ui/AdminRowActions'
import { AdminEditDialog } from './ui/AdminEditDialog'

type Kind = 'single' | 'multiple' | 'judgement' | 'text'
type Option = { id: string; text: string }
type Point = { id: string; mediaAtMs: number; position: number; stem: string; type: Kind; options: Option[]; answer: string[]; explanation: string }
type Draft = Omit<Point, 'id' | 'position'> & { id?: string }
const blank = (mediaAtMs: number): Draft => ({ mediaAtMs, stem: '', type: 'single', options: [{ id: 'a', text: '' }, { id: 'b', text: '' }], answer: [], explanation: '' })
const names: Record<Kind, string> = { single: '选择题', multiple: '多选题', judgement: '判断题', text: '问答题' }
const timeLabel = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}${ms % 1000 ? `.${String(ms % 1000).padStart(3, '0')}` : ''}`
async function api<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/v1/admin${path}`, { method, credentials: 'include', signal, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  if (!res.ok) { const data = await res.json().catch(() => null); throw new Error(typeof data?.detail === 'string' ? data.detail : '操作失败，请检查填写内容后重试。') }
  return res.status === 204 ? undefined as T : res.json()
}

export default function ReplayCheckpoints({ versionId, videoRef }: { versionId: string; videoRef: RefObject<HTMLVideoElement | null> }) {
  const [items, setItems] = useState<Point[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)
  const lock = useRef(false)
  const base = `/course-versions/${encodeURIComponent(versionId)}`
  useEffect(() => {
    const controller = new AbortController()
    api<Point[]>(`${base}/checkpoints`, 'GET', undefined, controller.signal)
      .then(points => { if (!controller.signal.aborted) setItems(points) })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '无法加载提问点。') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [base, retry])
  async function run(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(''); setMessage('')
    try { await action() } catch (e) { setError(e instanceof Error ? e.message : '操作失败，请重试。') }
    finally { lock.current = false; setBusy(false) }
  }
  function open(value: Draft) {
    if (draft && !window.confirm('当前题目尚未保存，放弃修改？')) return
    videoRef.current?.pause(); setDraft(value); setError(''); setMessage('')
  }
  function seek(time: number) {
    const video = videoRef.current
    if (!video || video.readyState < 1) { setError('请先等待视频预览加载完成。'); return }
    video.pause(); video.currentTime = time / 1000
    document.getElementById(`checkpoint-group-${time}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }
  function save() {
    if (!draft) return
    if (!draft.stem.trim()) { setError('请填写题目。'); return }
    if (draft.type !== 'text' && (draft.options.some(x => !x.text.trim()) || !draft.answer.length)) { setError('请填写选项并选择正确答案。'); return }
    const duration = videoRef.current?.duration
    if (duration && Number.isFinite(duration) && draft.mediaAtMs >= duration * 1000) { setError('提问点需要在视频结束之前，请定位后重新添加。'); return }
    void run(async () => {
      const saved = await api<Point>(draft.id ? `/checkpoint-questions/${encodeURIComponent(draft.id)}` : `${base}/checkpoint-questions`, draft.id ? 'PATCH' : 'POST', {
        media_at_ms: draft.mediaAtMs, type: draft.type, stem: draft.stem.trim(), required: true,
        options: draft.type === 'text' ? [] : draft.options.map(x => ({ ...x, text: x.text.trim() })),
        answer: draft.type === 'text' ? draft.answer.map(x => x.trim()).filter(Boolean) : draft.answer, explanation: draft.explanation.trim(),
      })
      setItems(xs => [...xs.filter(x => x.id !== saved.id), saved].sort((a, b) => a.mediaAtMs - b.mediaAtMs || a.position - b.position))
      setDraft(null); setMessage('题目已保存，发布回放后会在这个时间点提问。')
    })
  }
  const times = [...new Set(items.map(x => x.mediaAtMs))].sort((a, b) => a - b)
  return <section className="replay-checkpoints" aria-label="视频提问点">
    <header><h3>视频提问点</h3><p>暂停到要提问的位置，点击“添加题目”。同一个时间点可以添加多道题。</p><button type="button" className="admin-primary" disabled={busy || loading} onClick={() => { const video = videoRef.current; if (!video || video.readyState < 1) setError('请先等待视频预览加载完成。'); else open(blank(Math.round(video.currentTime * 1000))) }}>添加题目</button></header>
    {times.length > 0 && <nav className="replay-checkpoints__actions replay-checkpoints__timeline" aria-label="提问点时间线">{times.map(time => <button type="button" disabled={busy} key={time} onClick={() => seek(time)} aria-label={`定位 ${timeLabel(time)}，${items.filter(x => x.mediaAtMs === time).length} 道题`}>● {timeLabel(time)} · {items.filter(x => x.mediaAtMs === time).length} 题</button>)}</nav>}
    {!draft && error && <p role="alert" className="question-notice question-notice--error">{error} <button type="button" disabled={busy || loading} onClick={() => { setLoading(true); setError(''); setRetry(x => x + 1) }}>重新加载</button></p>}
    {message && <p role="status" className="question-notice">{message}</p>}
    {loading ? <p role="status">正在加载提问点…</p> : <>
      {times.length ? <ol className="replay-checkpoints__list">{times.map(time => <li key={time} id={`checkpoint-group-${time}`}><section className="replay-checkpoints__group">
        <div className="replay-checkpoints__row"><strong>{timeLabel(time)} · {items.filter(x => x.mediaAtMs === time).length} 道题</strong><div className="replay-checkpoints__actions"><button type="button" disabled={busy} onClick={() => seek(time)}>定位预览</button><button type="button" disabled={busy} onClick={() => open(blank(time))}>添加题目</button><button type="button" disabled={busy} onClick={() => { if (window.confirm('删除这个提问点及其中的所有题目？')) void run(async () => { await api(`${base}/checkpoint-groups/${time}`, 'DELETE'); setItems(xs => xs.filter(x => x.mediaAtMs !== time)); if (draft?.mediaAtMs === time) setDraft(null); setMessage('提问点及其中的题目已删除。') }) }}>删除提问点</button></div></div>
        <ol>{items.filter(x => x.mediaAtMs === time).map(point => <li key={point.id} className="replay-checkpoints__row"><div><small>{names[point.type]}</small><p>{point.stem}</p></div><AdminRowActions label={point.stem} disabled={busy} actions={[{ label: '编辑', onClick: () => open({ ...point, options: point.options.map(x => ({ ...x })), answer: [...point.answer] }) }, { label: '删除', danger: true, onClick: () => { if (window.confirm('删除这道题目？')) void run(async () => { await api(`/checkpoints/${encodeURIComponent(point.id)}`, 'DELETE'); setItems(xs => xs.filter(x => x.id !== point.id)); if (draft?.id === point.id) setDraft(null); setMessage('题目已删除。') }) } }]} /></li>)}</ol>
      </section></li>)}</ol> : <p>尚未添加提问点。暂停视频后，在当前播放位置添加第一道题。</p>}
      {draft && <AdminEditDialog title={`${draft.id ? '编辑题目' : '添加题目'} · ${timeLabel(draft.mediaAtMs)}`} wide busy={busy} onClose={() => { if (window.confirm('放弃这道题目尚未保存的修改？')) setDraft(null) }}>
        {error && <p role="alert" className="admin-dialog-error">{error}</p>}
        <Editor draft={draft} update={setDraft} busy={busy} save={save} cancel={() => { if (window.confirm('放弃这道题目尚未保存的修改？')) setDraft(null) }} />
      </AdminEditDialog>}
    </>}
  </section>
}

function Editor({ draft, update, busy, save, cancel }: { draft: Draft; update: (value: Draft) => void; busy: boolean; save: () => void; cancel: () => void }) {
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => update({ ...draft, [key]: value })
  return <fieldset disabled={busy} className="question-review question-edit-form"><legend>{draft.id ? '编辑题目' : '添加题目'} · {timeLabel(draft.mediaAtMs)}</legend>
    <div className="question-edit-grid"><label>题型<SelectField ariaLabel="题型" value={draft.type === 'multiple' ? 'single' : draft.type} disabled={busy} onChange={value => { const type = value as Kind; update({ ...draft, type, answer: [], options: type === 'judgement' ? [{ id: 'a', text: '正确' }, { id: 'b', text: '错误' }] : blank(draft.mediaAtMs).options }) }} options={[{ value: 'single', label: '选择题' }, { value: 'judgement', label: '判断题' }, { value: 'text', label: '问答题' }]} /></label><label className="question-edit-wide">题目<textarea maxLength={4000} rows={3} value={draft.stem} onChange={e => set('stem', e.target.value)} /></label></div>
    {draft.type === 'text' ? <label>参考答案（选填）<textarea maxLength={8000} rows={3} value={draft.answer[0] ?? ''} onChange={e => set('answer', [e.target.value])} /></label> : <fieldset className="question-options"><legend>{draft.type === 'judgement' ? '选择正确答案' : '选项与正确答案'}</legend>
      {(draft.type === 'single' || draft.type === 'multiple') && <label><input type="checkbox" checked={draft.type === 'multiple'} onChange={e => update({ ...draft, type: e.target.checked ? 'multiple' : 'single', answer: [] })} />允许多个正确答案</label>}
      {draft.options.map((option, index) => <div key={option.id}><label>{draft.type === 'judgement' ? option.text : `选项 ${option.id.toUpperCase()}`}{draft.type !== 'judgement' && <input value={option.text} onChange={e => set('options', draft.options.map((x, i) => i === index ? { ...x, text: e.target.value } : x))} />}</label><label><input name="replay-question-answer" type={draft.type === 'multiple' ? 'checkbox' : 'radio'} checked={draft.answer.includes(option.id)} onChange={() => set('answer', draft.type !== 'multiple' ? [option.id] : draft.answer.includes(option.id) ? draft.answer.filter(id => id !== option.id) : [...draft.answer, option.id])} />正确答案</label>{draft.type !== 'judgement' && draft.options.length > 2 && <button type="button" onClick={() => update({ ...draft, options: draft.options.filter(x => x.id !== option.id), answer: draft.answer.filter(x => x !== option.id) })}>删除选项</button>}</div>)}
      {draft.type !== 'judgement' && draft.options.length < 10 && <button type="button" onClick={() => { const id = 'abcdefghij'.split('').find(x => !draft.options.some(option => option.id === x))!; set('options', [...draft.options, { id, text: '' }]) }}>添加选项</button>}
    </fieldset>}
    <label>解析（选填）<textarea maxLength={8000} rows={2} value={draft.explanation} onChange={e => set('explanation', e.target.value)} /></label><div className="replay-checkpoints__actions"><button type="button" onClick={cancel}>取消</button><button type="button" className="admin-primary" onClick={save}>{busy ? '正在保存…' : '保存题目'}</button></div>
  </fieldset>
}
