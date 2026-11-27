import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { MUSEUM_FLOORS, museumVideoFromApi, museumVideoRows, validateMuseumFile, validateMuseumVideo, type MuseumVideo } from './museum-data'
import FileUploadCard, { type UploadPhase } from './ui/FileUploadCard'
import { SelectField } from './ui/SelectField'
import { uploadForm } from './ui/upload-form'
import { SortableTableHeader } from './ui/SortableTableHeader'
import { sortTableRows, useTableSort } from './ui/table-sort'
import { AdminRowActions } from './ui/AdminRowActions'
import { AdminEditDialog } from './ui/AdminEditDialog'

const API = '/api/v1/admin/museum-videos'
async function request(path = '', init?: RequestInit) {
  const res = await fetch(`${API}${path}`, { credentials: 'include', ...init })
  if (res.status === 403) throw new Error('FORBIDDEN')
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail || '请求失败')
  return res.status === 204 ? null : res.json()
}

export default function MuseumManager() {
  const [items, setItems] = useState<MuseumVideo[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [editorError, setEditorError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState(false)
  const [floor, setFloor] = useState('')
  const [hall, setHall] = useState('')
  const [theme, setTheme] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [replayUrl, setReplayUrl] = useState('')
  const [query, setQuery] = useState('')
  const { sort, toggleSort } = useTableSort()
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>('ready')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setItems(museumVideoRows(await request())) }
    catch (e) { setError(e instanceof Error ? e.message : 'LOAD') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { const timer = window.setTimeout(() => { void load() }, 0); return () => window.clearTimeout(timer) }, [load])
  const reset = () => { setEditor(false); setFloor(''); setHall(''); setTheme(''); setFile(null); setReplayUrl(''); setUploadPhase('ready'); setEditorError('') }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busyRef.current) return
    const issue = validateMuseumVideo(Number(floor), Number(hall), theme, file)
    if (issue || !file) { setEditorError(issue || '请选择视频文件。'); return }
    busyRef.current = true; setBusy(true); setEditorError(''); setUploadProgress(0); setUploadPhase('uploading')
    const data = new FormData()
    data.set('floor', floor); data.set('hall', hall); data.set('theme', theme.trim()); data.set('video', file); data.set('replay_url', replayUrl.trim())
    try {
      const row = museumVideoFromApi(await uploadForm<Parameters<typeof museumVideoFromApi>[0]>(API, data, (value) => { setUploadProgress(value); if (value === 100) setUploadPhase('processing') }))
      setItems((current) => [row, ...current]); reset(); setNotice('视频已保存为草稿。')
    } catch (e) {
      setUploadPhase('error')
      setEditorError(e instanceof Error && e.message === 'FORBIDDEN' ? '你没有上传视频的权限。' : e instanceof Error ? e.message : '上传失败')
    } finally { busyRef.current = false; setBusy(false) }
  }

  async function change(item: MuseumVideo, action: 'publish' | 'draft' | 'delete') {
    if (busyRef.current || (action === 'delete' && !window.confirm(`确定删除“${item.theme}”吗？`))) return
    busyRef.current = true; setBusy(true); setError('')
    try {
      if (action === 'delete') {
        await request(`/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
        setItems((current) => current.filter((row) => row.id !== item.id))
      } else {
        const row = museumVideoFromApi(await request(`/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: action }) }))
        setItems((current) => current.map((value) => value.id === item.id ? row : value))
      }
    } catch (e) { setError(e instanceof Error && e.message === 'FORBIDDEN' ? '你没有执行此操作的权限。' : e instanceof Error ? e.message : '操作失败，请重试。') }
    finally { busyRef.current = false; setBusy(false) }
  }

  const filtered = items.filter((item) => `${item.theme} ${item.hall}`.toLowerCase().includes(query.toLowerCase()))
  const visible = sortTableRows(filtered, sort, (item, key) => {
    switch (key) {
      case 'theme': return item.theme
      case 'location': return `${item.floor}层${item.hall}号展厅`
      case 'file': return item.filename
      case 'status': return item.status
      default: return null
    }
  })
  return <>
    <div className="admin-toolbar museum-toolbar"><label className="admin-search"><span className="sr-only">搜索视频</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索主题或展厅" /></label><button className="admin-primary" disabled={loading || busy || error === 'FORBIDDEN'} onClick={() => { setEditorError(''); setEditor(true) }}><Plus />上传视频</button></div>
    {error && <p className="admin-live-notice admin-error" role="alert">{error === 'FORBIDDEN' ? '你没有科技馆视频管理权限。' : error} {error !== 'FORBIDDEN' && <button onClick={() => void load()}>重试</button>}</p>}
    {notice && <p className="admin-live-notice admin-save-success" role="status">{notice}</p>}
    {editor && <AdminEditDialog title="上传视频" busy={busy} wide onClose={reset}><form className="admin-editor" onSubmit={submit} aria-busy={busy}>
      <div><label>楼层</label><SelectField ariaLabel="楼层" value={floor} onChange={setFloor} required disabled={busy} placeholder="请选择楼层" options={MUSEUM_FLOORS.map((name, index) => ({ value: String(index + 1), label: `第 ${index + 1} 层 · ${name}` }))} /></div>
      <div><label htmlFor="museum-hall">展厅编号</label><input id="museum-hall" type="number" min="1" value={hall} onChange={(e) => setHall(e.target.value)} required disabled={busy} /></div>
      <div className="admin-editor-wide"><label htmlFor="museum-theme">展示主题</label><input id="museum-theme" value={theme} onChange={(e) => setTheme(e.target.value)} maxLength={120} required disabled={busy} /></div>
      <div className="admin-editor-wide"><label htmlFor="museum-replay-url">原回放链接（可选）</label><input id="museum-replay-url" type="url" value={replayUrl} onChange={(e) => setReplayUrl(e.target.value)} maxLength={2048} placeholder="https://…" disabled={busy} /><small>填写后，学习者点击展厅会直接打开此链接；留空则在站内播放上传的视频。</small></div>
      <div className="admin-editor-wide"><FileUploadCard title="上传专题视频" hint="支持 MP4、WebM，单个文件不超过 500 MB。" files={file ? [file] : []} accept=".mp4,.webm,video/mp4,video/webm" disabled={busy} phase={uploadPhase} progress={uploadProgress}
        onFilesChange={(incoming) => { if (incoming.length !== 1) { setEditorError('请选择单个视频文件。'); return }; const issue = validateMuseumFile(incoming[0]); if (issue) { setEditorError(issue); return }; setFile(incoming[0]); setEditorError(''); setUploadPhase('ready') }}
        onFileRemove={() => { setFile(null); setEditorError(''); setUploadPhase('ready') }} /></div>
      {editorError && <p className="admin-dialog-error" role="alert">{editorError}</p>}
      <div className="admin-form-actions"><button type="button" disabled={busy} onClick={reset}>取消</button><button className="admin-primary" disabled={busy}>{busy ? '正在上传…' : '保存为草稿'}</button></div>
    </form></AdminEditDialog>}
    {loading ? <div className="admin-empty" role="status"><strong>正在加载视频…</strong></div> : !error && (filtered.length ? <div className="admin-table-wrap"><table className="admin-table museum-table"><thead><tr><SortableTableHeader label="展示主题" sortKey="theme" sort={sort} onSort={toggleSort} /><SortableTableHeader label="楼层 / 展厅" sortKey="location" sort={sort} onSort={toggleSort} /><SortableTableHeader label="文件" sortKey="file" sort={sort} onSort={toggleSort} /><SortableTableHeader label="状态" sortKey="status" sort={sort} onSort={toggleSort} /><th scope="col">操作</th></tr></thead><tbody>{visible.map((item) => <tr key={item.id}><td data-label="展示主题"><strong>{item.theme}</strong></td><td data-label="楼层 / 展厅">{item.floor ? `${item.floor}F · ${item.hall} 号展厅` : '未标注'}</td><td data-label="文件">{item.videoUrl ? <a href={item.videoUrl} target="_blank" rel="noreferrer">{item.filename || '打开视频'}</a> : item.filename || '—'}</td><td data-label="状态"><span className={`admin-status admin-status-${item.status}`}>{item.status}</span></td><td data-label="操作"><AdminRowActions label={item.theme} disabled={busy} actions={[{ label: item.status === '已发布' ? '转为草稿' : '发布', onClick: () => void change(item, item.status === '已发布' ? 'draft' : 'publish') }, { label: '删除', danger: true, onClick: () => void change(item, 'delete') }]} /></td></tr>)}</tbody></table></div> : <div className="admin-empty"><strong>暂无展厅视频</strong><span>视频上传并审核发布后会显示在这里。</span></div>)}
  </>
}
