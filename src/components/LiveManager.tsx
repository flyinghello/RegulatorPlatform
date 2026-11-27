import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { validateLiveEvent, type LiveEvent } from './live-data'
import ReplayManager from './ReplayManager'
import { DateTimeRangeField } from './ui/DatePickerField'
import { formatDateTime } from '../lib/date-ui'
import { SortableTableHeader } from './ui/SortableTableHeader'
import { sortTableRows, useTableSort } from './ui/table-sort'
import { AdminRowActions } from './ui/AdminRowActions'
import { AdminEditDialog } from './ui/AdminEditDialog'

const API = '/api/v1/admin/live-events'
const MAX_COVER_BYTES = 5 * 1024 * 1024
type LivePage = 'history' | 'replays'
const emptyEvent = (): LiveEvent => ({ id: '', title: '', time: '', endTime: '', speaker: '', description: '', url: '' })
const HTTPS_PREFIX = 'https://'
function platformJoinUrl(id: string) { return `${window.location.origin}/#live/${encodeURIComponent(id)}` }
function withoutProtocol(value: string) { return value.trim().replace(/^https?:\/\//i, '') }
function createdLabel(value?: number) { return value ? formatDateTime(new Date(value * 1000)) : '—' }

async function request(path = '', init?: RequestInit) {
  const response = await fetch(`${API}${path}`, { credentials: 'include', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, ...init })
  if (response.status === 403) throw new Error('FORBIDDEN')
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || '请求失败，请稍后重试。')
  return response.status === 204 ? null : response.json()
}

async function uploadCover(id: string, file: File) {
  const body = new FormData()
  body.append('cover', file)
  const response = await fetch(`${API}/${encodeURIComponent(id)}/cover`, { method: 'PUT', credentials: 'include', body })
  if (response.status === 403) throw new Error('FORBIDDEN')
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || '封面上传失败，请稍后重试。')
}

type ApiLiveEvent = { id: string; title: string; speaker: string; description: string; start_at: string; end_at: string; url: string; cover_url?: string | null; created_at: number }
function shanghaiInput(value: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value))
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`
}
function toLiveEvent(item: ApiLiveEvent): LiveEvent { return { id: item.id, title: item.title, speaker: item.speaker, description: item.description, time: shanghaiInput(item.start_at), endTime: shanghaiInput(item.end_at), url: item.url, coverUrl: item.cover_url ?? undefined, createdAt: item.created_at } }
function rows(value: unknown): LiveEvent[] { const items = Array.isArray(value) ? value as ApiLiveEvent[] : (value as { items?: ApiLiveEvent[] })?.items ?? []; return items.map(toLiveEvent) }

export default function LiveManager({ initialPage = 'history' }: { initialPage?: LivePage }) {
  const [items, setItems] = useState<LiveEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [savedJoinUrl, setSavedJoinUrl] = useState('')
  const [query, setQuery] = useState('')
  const { sort, toggleSort } = useTableSort()
  const [page, setPage] = useState<LivePage>(initialPage)
  const [visitedReplays, setVisitedReplays] = useState(initialPage === 'replays')
  const [draft, setDraft] = useState<LiveEvent>(emptyEvent)
  const [editorOpen, setEditorOpen] = useState(false)
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverPreview, setCoverPreview] = useState('')
  const coverPreviewRef = useRef('')
  const coverInputRef = useRef<HTMLInputElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const replayPanelRef = useRef<HTMLElement>(null)
  const liveLoadStarted = useRef(false)
  useEffect(() => () => { if (coverPreviewRef.current) URL.revokeObjectURL(coverPreviewRef.current) }, [])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setItems(rows(await request())) }
    catch (cause) { setError(cause instanceof Error && cause.message === 'FORBIDDEN' ? '你没有直播管理权限，请使用培训管理员或系统管理员账号登录。' : '无法加载直播数据，请检查网络后重试。') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    if (page === 'replays' || liveLoadStarted.current) return
    const timer = window.setTimeout(() => { liveLoadStarted.current = true; void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load, page])
  useEffect(() => {
    tabsRef.current?.closest('.admin-content')?.scrollTo({ top: 0 })
    if (page !== 'replays') replayPanelRef.current?.querySelectorAll('video').forEach((video) => video.pause())
  }, [page])
  const filtered = items.filter((item) => `${item.title} ${item.speaker} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()))
  const visible = sortTableRows(filtered, sort, (item, key) => {
    switch (key) {
      case 'title': return item.title
      case 'time': return item.time
      case 'speaker': return item.speaker
      case 'created': return item.createdAt
      default: return null
    }
  })
  const update = (key: keyof LiveEvent, value: string) => setDraft((current) => ({ ...current, [key]: value }))
  const clearCoverSelection = () => {
    if (coverPreviewRef.current) URL.revokeObjectURL(coverPreviewRef.current)
    coverPreviewRef.current = ''
    setCoverFile(null)
    setCoverPreview('')
    if (coverInputRef.current) coverInputRef.current.value = ''
  }
  const chooseCover = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { clearCoverSelection(); setError('封面仅支持 JPG、PNG 或 WebP 图片。'); return }
    if (file.size > MAX_COVER_BYTES) { clearCoverSelection(); setError('封面图片不能超过 5 MB。'); return }
    clearCoverSelection()
    const preview = URL.createObjectURL(file)
    coverPreviewRef.current = preview
    setCoverFile(file)
    setCoverPreview(preview)
    setError('')
  }
  const create = () => { clearCoverSelection(); setDraft(emptyEvent()); setEditorOpen(true); setMessage(''); setSavedJoinUrl(''); setError('') }
  const closeEditor = () => { clearCoverSelection(); setDraft(emptyEvent()); setEditorOpen(false); setError('') }
  const showReplays = () => { setVisitedReplays(true); setPage('replays') }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (savingRef.current) return
    const validationError = validateLiveEvent(draft)
    if (validationError) { setError(validationError); return }
    savingRef.current = true; setSaving(true); setError(''); setMessage(''); setSavedJoinUrl('')
    const body = { title: draft.title.trim(), speaker: draft.speaker.trim(), description: draft.description.trim(), url: draft.url.trim(), start_at: `${draft.time}:00+08:00`, end_at: `${draft.endTime}:00+08:00`, timezone: 'Asia/Shanghai' }
    try {
      const saved = await request(draft.id ? `/${encodeURIComponent(draft.id)}` : '', { method: draft.id ? 'PATCH' : 'POST', body: JSON.stringify(body) }) as ApiLiveEvent
      if (coverFile) {
        if (!draft.id) setDraft((current) => ({ ...current, id: saved.id }))
        try { await uploadCover(saved.id, coverFile) }
        catch (cause) {
          setItems((current) => [toLiveEvent(saved), ...current.filter((item) => item.id !== saved.id)])
          const detail = cause instanceof Error && cause.message === 'FORBIDDEN' ? '你没有上传封面的权限。' : cause instanceof Error ? cause.message : '请重试。'
          throw new Error(`直播信息已保存，但封面上传失败：${detail} 再次保存即可重试封面上传。`, { cause })
        }
      }
      clearCoverSelection(); setDraft(emptyEvent()); setEditorOpen(false); setPage('history'); setMessage(draft.id ? '直播修改已保存。' : '直播已发布，记录显示在最前。'); setSavedJoinUrl(platformJoinUrl(saved.id))
      try { setItems(rows(await request())) }
      catch { setError('直播已保存，但历史记录刷新失败。请点击重试，无需再次提交。') }
    } catch (cause) {
      setError(cause instanceof Error && cause.message === 'FORBIDDEN' ? '你没有保存直播的权限。' : cause instanceof Error ? cause.message : '保存失败，请重试。')
    } finally { savingRef.current = false; setSaving(false) }
  }

  async function remove(item: LiveEvent) {
    if (savingRef.current || !window.confirm(`确定删除直播“${item.title}”吗？`)) return
    savingRef.current = true; setSaving(true); setError(''); setMessage(''); setSavedJoinUrl('')
    try { await request(`/${encodeURIComponent(item.id)}`, { method: 'DELETE' }); setItems((current) => current.filter((row) => row.id !== item.id)); setMessage('直播已删除。') }
    catch (cause) { setError(cause instanceof Error && cause.message === 'FORBIDDEN' ? '你没有删除直播的权限。' : '删除失败，请重试。') }
    finally { savingRef.current = false; setSaving(false) }
  }

  const editorForm = <form className="admin-editor" onSubmit={save} noValidate>
        {error && <p className="admin-dialog-error" role="alert">{error}</p>}
        <div><label htmlFor="live-title">直播主题 *</label><input id="live-title" required maxLength={200} disabled={saving} value={draft.title} onChange={(event) => update('title', event.target.value)} /></div>
        <div><label htmlFor="live-speaker">主讲人 *</label><input id="live-speaker" required maxLength={100} disabled={saving} value={draft.speaker} onChange={(event) => update('speaker', event.target.value)} /></div>
        <fieldset className="admin-editor-wide admin-date-range-field"><legend id="live-date-range-label">直播时间 *</legend><DateTimeRangeField labelId="live-date-range-label" start={draft.time} end={draft.endTime} disabled={saving} onChange={(time, endTime) => setDraft((current) => ({ ...current, time, endTime }))} /></fieldset>
        <div className="admin-editor-wide"><label htmlFor="live-url">直播链接 *</label><div className="admin-url-prefix"><span>{HTTPS_PREFIX}</span><input id="live-url" required disabled={saving} value={withoutProtocol(draft.url)} placeholder="vc.feishu.cn/j/713027177" onChange={(event) => { const address = withoutProtocol(event.target.value); update('url', address ? `${HTTPS_PREFIX}${address}` : '') }} /></div></div>
        <div className="admin-editor-wide"><label htmlFor="live-description">简要介绍 *</label><textarea id="live-description" required maxLength={2000} rows={4} disabled={saving} value={draft.description} onChange={(event) => update('description', event.target.value)} /></div>
        <div className="admin-live-cover admin-editor-wide">
          <div className="admin-live-cover__preview"><img src={coverPreview || draft.coverUrl || '/assets/live-covers/clinical-training.webp'} alt="直播封面预览" /><span>{coverFile ? '待保存的新封面' : draft.coverUrl ? '当前封面' : '默认示意封面'}</span></div>
          <div className="admin-live-cover__details"><strong>直播封面</strong><p>选择一张图片，保存后将显示在研发中心直播间。未上传时继续使用示意封面。</p><small>支持 JPG、PNG、WebP，最大 5 MB。前台会裁切为正方形，建议将重点内容放在画面中央。</small><input ref={coverInputRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" onChange={chooseCover} disabled={saving} className="admin-live-cover__input" aria-label="选择直播封面图片" /><div className="admin-live-cover__actions"><button type="button" disabled={saving} onClick={() => coverInputRef.current?.click()}>{draft.coverUrl || coverFile ? '更换封面' : '选择封面'}</button>{coverFile && <button type="button" disabled={saving} onClick={clearCoverSelection}>取消本次选择</button>}</div></div>
        </div>
        <div className="admin-form-actions"><button type="button" disabled={saving} onClick={closeEditor}>取消</button><button className="admin-primary" type="submit" disabled={saving}>{saving ? '正在保存…' : draft.id ? '保存修改' : '保存直播'}</button></div>
      </form>
  return <>
    <div className="admin-live-tabs ui-tabs" role="tablist" aria-label="直播管理页面" ref={tabsRef}>
      <button type="button" role="tab" id="live-tab-history" aria-selected={page === 'history'} aria-controls="live-panel-history" className={`ui-tab${page === 'history' ? ' is-active' : ''}`} disabled={saving} onClick={() => setPage('history')}>直播记录 {!loading && <span>{items.length}</span>}</button>
      <button type="button" role="tab" id="live-tab-replays" aria-selected={page === 'replays'} aria-controls="live-panel-replays" className={`ui-tab${page === 'replays' ? ' is-active' : ''}`} disabled={saving} onClick={showReplays}>往期回放</button>
    </div>
    {page !== 'replays' && !editorOpen && error && <p className="admin-live-notice admin-error" role="alert">{error} {(error.startsWith('无法加载直播数据') || error.includes('历史记录刷新失败')) && <button type="button" onClick={() => void load()} disabled={loading || saving}>重试</button>}</p>}
    {page !== 'replays' && message && <p className="admin-live-notice admin-save-success" role="status">{message} {savedJoinUrl && <>中转链接：<a href={savedJoinUrl} target="_blank" rel="noopener noreferrer">{savedJoinUrl}</a></>}</p>}
    {page === 'history' && <section role="tabpanel" id="live-panel-history" aria-labelledby="live-tab-history">
      <div className="admin-toolbar"><label className="admin-search"><span className="sr-only">搜索直播</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索直播主题、主讲人或简介" /></label><button className="admin-primary" disabled={saving} onClick={create}><Plus />新建直播</button></div>
      {loading ? <div className="admin-empty" role="status"><strong>正在加载直播…</strong></div> : filtered.length ? <div className="admin-table-wrap"><table className="admin-table admin-live-table"><thead><tr><SortableTableHeader label="直播主题 / 简介" sortKey="title" sort={sort} onSort={toggleSort} /><SortableTableHeader label="直播时间" sortKey="time" sort={sort} onSort={toggleSort} /><SortableTableHeader label="主讲人" sortKey="speaker" sort={sort} onSort={toggleSort} /><SortableTableHeader label="创建时间" sortKey="created" sort={sort} onSort={toggleSort} /><th scope="col">平台入口</th><th scope="col">操作</th></tr></thead><tbody>{visible.map((item) => <tr key={item.id}>
        <td data-label="直播主题"><strong>{item.title}</strong><p>{item.description}</p></td>
        <td data-label="直播时间"><span className="ui-date-range"><time className="ui-date" dateTime={item.time}>{item.time.replace('T', ' ')}</time><span className="ui-date-range__separator">至</span><time className="ui-date" dateTime={item.endTime}>{item.endTime.replace('T', ' ')}</time></span></td>
        <td data-label="主讲人">{item.speaker}</td>
        <td data-label="创建时间">{item.createdAt ? <time className="ui-date" dateTime={new Date(item.createdAt * 1000).toISOString()}>{createdLabel(item.createdAt)}</time> : '—'}</td>
        <td data-label="平台入口"><a href={platformJoinUrl(item.id)} target="_blank" rel="noopener noreferrer" aria-label={`通过平台进入飞书直播：${item.title}`}>/#live/{item.id}</a></td>
        <td data-label="操作"><AdminRowActions label={item.title} disabled={saving} actions={[{ label: '编辑', onClick: () => { clearCoverSelection(); setDraft({ ...item }); setEditorOpen(true); setError(''); setMessage('') } }, { label: '删除', danger: true, onClick: () => void remove(item) }]} /></td>
      </tr>)}</tbody></table></div> : <div className="admin-empty"><strong>{query ? '没有匹配的直播' : '暂无直播'}</strong><span>{query ? '尝试其他搜索条件。' : '尚未发布任何直播。'}</span>{!query && <button onClick={create}>新建直播</button>}</div>}
    </section>}
    {editorOpen && <AdminEditDialog title={draft.id ? '编辑直播信息' : '新建直播'} busy={saving} wide onClose={closeEditor}>{editorForm}</AdminEditDialog>}
    <section ref={replayPanelRef} role="tabpanel" id="live-panel-replays" aria-labelledby="live-tab-replays" hidden={page !== 'replays'}>{visitedReplays && <ReplayManager />}</section>
  </>
}
