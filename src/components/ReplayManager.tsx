import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import VideoControls from './VideoControls'
import ReplayCheckpoints from './ReplayCheckpoints'
import FileUploadCard, { type UploadPhase } from './ui/FileUploadCard'
import { uploadForm } from './ui/upload-form'
import { SortableTableHeader } from './ui/SortableTableHeader'
import { sortTableRows, useTableSort } from './ui/table-sort'
import { AdminRowActions } from './ui/AdminRowActions'
import { AdminEditDialog } from './ui/AdminEditDialog'

type Replay = { id: string; course_id: string; version: number; title: string; speaker?: string; topic?: string; description?: string; media_url?: string; subtitles_url?: string | null; source_version_ids_json?: string; completion_coverage?: number; status: string }
type Draft = { id: string; title: string; speaker: string; topic: string; description: string; mediaUrl: string }
const emptyDraft = (): Draft => ({ id: '', title: '', speaker: '', topic: '', description: '', mediaUrl: '' })
function errorMessage(error: unknown) { return error instanceof Error ? error.message : '操作失败，请重试。' }
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1/admin${path}`, { ...init, credentials: 'include', headers: init?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' } })
  const body = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('请使用培训管理员或系统管理员账号登录。')
    const detail: unknown = body?.detail
    throw new Error(typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map((item: { msg?: string }) => item.msg || '字段无效').join('；') : `请求失败（${response.status}），请重试。`)
  }
  return body as T
}

export default function ReplayManager() {
  const previewRef = useRef<HTMLVideoElement>(null)
  const [items, setItems] = useState<Replay[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const { sort, toggleSort } = useTableSort()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>('ready')
  const load = useCallback(async () => {
    setLoading(true)
    try { const data = await request<{ courseVersions?: Replay[] }>('/content'); setItems(data.courseVersions ?? []) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { const timer = window.setTimeout(() => { void load().catch((e: unknown) => setError(errorMessage(e))) }, 0); return () => window.clearTimeout(timer) }, [load])
  const refresh = async () => { setError(''); try { await load() } catch (e) { setError(errorMessage(e)) } }
  const open = (item?: Replay) => {
    setDraft(item ? { id: item.id, title: item.title, speaker: item.speaker ?? '', topic: item.topic ?? '', description: item.description ?? '', mediaUrl: item.media_url ?? '' } : emptyDraft())
    setFile(null); setUploadProgress(0); setUploadPhase('ready'); setError(''); setNotice('')
  }
  const closeEditor = () => { previewRef.current?.pause(); setDraft(null); setFile(null); setError('') }
  const update = (key: 'title' | 'speaker' | 'topic' | 'description' | 'mediaUrl', value: string) => setDraft((current) => current ? { ...current, [key]: value } : current)
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!draft || busyRef.current) return
    busyRef.current = true; setBusy(true); setError(''); setNotice('')
    const current = draft
    try {
      if (!current.title.trim()) throw new Error('请填写回放标题。')
      if (!file && !current.mediaUrl) throw new Error('请填写飞书回放链接，再保存为草稿。')
      const data = new FormData()
      data.set('title', current.title.trim()); data.set('speaker', current.speaker.trim())
      data.set('topic', current.topic.trim()); data.set('description', current.description.trim())
      if (file) data.set('video', file)
      if (current.mediaUrl.startsWith('https://')) data.set('replay_url', current.mediaUrl.trim())
      if (file) { setUploadProgress(0); setUploadPhase('uploading') }
      const saved = file
        ? await uploadForm<Replay>(`/api/v1/admin${current.id ? `/replays/${encodeURIComponent(current.id)}` : '/replays'}`, data, (value) => { setUploadProgress(value); if (value === 100) setUploadPhase('processing') }, current.id ? 'PATCH' : 'POST')
        : await request<Replay>(current.id ? `/replays/${encodeURIComponent(current.id)}` : '/replays', { method: current.id ? 'PATCH' : 'POST', body: data })
      setItems((rows) => [saved, ...rows.filter((row) => row.id !== saved.id)])
      setDraft({ id: saved.id, title: saved.title, speaker: saved.speaker ?? '', topic: saved.topic ?? '', description: saved.description ?? '', mediaUrl: saved.media_url ?? '' }); setFile(null); setUploadPhase('completed')
      setNotice('草稿已保存，关闭窗口后可发布。回放将直接打开所配置的链接。')
    } catch (e) {
      setError(errorMessage(e)); if (file) setUploadPhase('error')
    }
    finally { busyRef.current = false; setBusy(false) }
  }
  async function mutate(item: Replay, action: 'publish' | 'unpublish' | 'delete') {
    if (busyRef.current) return
    if (action === 'delete' && !window.confirm(`确定删除草稿“${item.title}”吗？`)) return
    busyRef.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const saved = await request<Replay>(`/course-versions/${encodeURIComponent(item.id)}${action === 'delete' ? '' : `/${action}`}`, { method: action === 'delete' ? 'DELETE' : 'POST' })
      if (action === 'delete') setItems((rows) => rows.filter((row) => row.id !== item.id))
      else if (action === 'publish') setItems((rows) => rows.map((row) => row.id === item.id ? saved : row.course_id === item.course_id && row.status === 'published' ? { ...row, status: 'superseded' } : row))
      else setItems((rows) => rows.map((row) => row.id === item.id ? { ...row, status: 'draft' } : row))
      if (draft?.id === item.id) { setDraft(null); setFile(null) }
      setNotice(action === 'publish' ? '回放已发布。' : action === 'unpublish' ? '已转为草稿，可以编辑信息和上传视频。' : '草稿已删除。')
    } catch (e) { setError(errorMessage(e)) }
    finally { busyRef.current = false; setBusy(false) }
  }
  const filtered = items.filter((item) => `${item.title} ${item.speaker ?? ''} ${item.topic ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  const visible = sortTableRows(filtered, sort, (item, key) => {
    switch (key) {
      case 'title': return item.title
      case 'status': return item.status
      default: return null
    }
  })
  return <>
    <div className="admin-toolbar"><label className="admin-search"><span className="sr-only">搜索回放</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索标题、主讲人或主题" /></label><button className="admin-primary" disabled={busy || loading} onClick={() => open()}><Plus />上传回放</button></div>
    {!draft && error && <div className="admin-empty" role="alert"><strong>操作未完成</strong><span>{error}</span><button disabled={busy} onClick={() => void refresh()}>刷新列表</button></div>}
    {!draft && notice && <p className="admin-save-success" role="status">{notice}</p>}
    {draft && <AdminEditDialog title={draft.id ? '编辑回放' : '上传回放'} wide busy={busy} onClose={closeEditor}>
    <form className="admin-editor" onSubmit={(e) => void save(e)} aria-busy={busy}>
      {error && <p className="admin-dialog-error" role="alert">{error}</p>}
      {notice && <p className="admin-save-success admin-editor-wide" role="status">{notice}</p>}
      <div><label htmlFor="replay-title">回放标题（必填）</label><input id="replay-title" autoFocus required disabled={busy} value={draft.title} onChange={(e) => update('title', e.target.value)} /></div>
      <div><label htmlFor="replay-speaker">主讲人</label><input id="replay-speaker" disabled={busy} value={draft.speaker} onChange={(e) => update('speaker', e.target.value)} /></div>
      <div className="admin-editor-wide"><label htmlFor="replay-url">飞书回放链接</label><input id="replay-url" type="url" placeholder="https://…" disabled={busy} value={draft.mediaUrl.startsWith('/') ? '' : draft.mediaUrl} onChange={(e) => update('mediaUrl', e.target.value)} /><small>学员点击回放后直接跳转飞书，与直播入口一致。</small></div>
      <div className="admin-editor-wide"><label htmlFor="replay-topic">主题</label><input id="replay-topic" disabled={busy} value={draft.topic} onChange={(e) => update('topic', e.target.value)} /></div>
      <div className="admin-editor-wide"><label htmlFor="replay-description">介绍</label><textarea id="replay-description" rows={4} disabled={busy} value={draft.description} onChange={(e) => update('description', e.target.value)} /></div>
      <div className="admin-editor-wide"><FileUploadCard title="上传回放视频" hint="支持 MP4、WebM、MOV，最大 500 MB；MOV 的浏览器播放支持可能不同，建议使用 MP4。" files={file ? [file] : []} accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime" disabled={busy} phase={uploadPhase} progress={uploadProgress} onFilesChange={(incoming) => { const selected = incoming[0]; if (incoming.length > 1 || !/\.(mp4|webm|mov)$/i.test(selected.name) || selected.size > 500 * 1024 * 1024 || !selected.size) { setError('请选择单个非空 MP4、WebM 或 MOV 视频，文件不能超过 500 MB。'); return }; setFile(selected); setUploadPhase('ready'); setError('') }} onFileRemove={() => { setFile(null); setUploadPhase('ready') }} /></div>
      <div className="admin-editor-wide"><small>{file ? `已选择：${file.name}，点击保存草稿后上传。` : draft.mediaUrl ? '已保存视频；可选择新文件替换。' : '请选择视频，与课程信息一起保存为草稿，再发布。'}</small></div>
      {draft.mediaUrl.startsWith('/api/v1/replay-media/') && <div className="admin-editor-wide"><label>已保存视频预览</label><div className="replay-preview"><video ref={previewRef} playsInline preload="metadata" src={draft.mediaUrl} style={{ width: '100%', maxHeight: 320 }} onError={() => setError('视频预览加载失败，请检查地址或使用浏览器支持的视频格式。')} /><VideoControls videoRef={previewRef} /></div></div>}
      <div className="admin-form-actions"><button type="button" disabled={busy} onClick={closeEditor}>取消</button><button className="admin-primary" disabled={busy}>{busy ? (file ? '正在保存并上传…' : '正在保存…') : '保存草稿'}</button></div>
    </form>
    {draft.id && draft.mediaUrl.startsWith('/api/v1/replay-media/') && <ReplayCheckpoints key={draft.id} versionId={draft.id} videoRef={previewRef} />}
    </AdminEditDialog>}
    {loading ? <div className="admin-empty" role="status"><strong>正在加载回放…</strong></div> : filtered.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><SortableTableHeader label="回放名称" sortKey="title" sort={sort} onSort={toggleSort} /><th scope="col">信息</th><SortableTableHeader label="状态" sortKey="status" sort={sort} onSort={toggleSort} /><th scope="col">操作</th></tr></thead><tbody>{visible.map((item) => { const status = item.status === 'published' ? '已发布' : item.status === 'draft' ? '草稿' : item.status === 'superseded' ? '已替代' : '已撤回'; return <tr key={item.id}><td data-label="回放名称"><strong>{item.title}</strong><small>{item.topic || '主题未填写'}</small></td><td data-label="信息"><span>{item.speaker || '主讲人未填写'} · 版本 {item.version}</span><p>{item.description || '介绍未填写'}</p><small>{item.media_url ? '已添加视频' : '视频待上传'}</small></td><td data-label="状态"><span className={`admin-status admin-status-${status}`}>{status}</span></td><td data-label="操作">{item.status === 'published' ? <AdminRowActions label={item.title} disabled={busy} actions={[{ label: '转为草稿', onClick: () => void mutate(item, 'unpublish') }]} /> : item.status === 'draft' ? <AdminRowActions label={item.title} disabled={busy} actions={[{ label: '编辑', onClick: () => open(item) }, { label: '发布', disabled: Boolean(draft) || !item.media_url, title: draft ? '请关闭编辑窗口后再发布' : !item.media_url ? '请先编辑并上传视频' : undefined, onClick: () => void mutate(item, 'publish') }, { label: '删除', danger: true, onClick: () => void mutate(item, 'delete') }]} /> : <span>只读版本</span>}</td></tr> })}</tbody></table></div> : <div className="admin-empty"><strong>{query ? '没有匹配回放' : '暂无回放'}</strong><span>{query ? '尝试其他搜索条件。' : '点击“上传回放”添加视频和课程信息。'}</span></div>}
  </>
}
