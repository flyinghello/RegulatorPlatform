import { useCallback, useEffect, useRef, useState } from 'react'
import { isActiveAiJob, wikiApi, type BookSummaryBatch } from '../lib/wiki-api'
import { startLibrarySummaryPoll } from './library/library-summary-poll'
import { Upload } from 'lucide-react'
import './library-book-manager.css'
import FileUploadCard, { type UploadPhase } from './ui/FileUploadCard'
import { uploadForm } from './ui/upload-form'
import { formatDate } from '../lib/date-ui'
import { SortableTableHeader } from './ui/SortableTableHeader'
import { sortTableRows, useTableSort } from './ui/table-sort'
import { AdminRowActions } from './ui/AdminRowActions'
import { AdminEditDialog } from './ui/AdminEditDialog'

type Book = { id: string; title: string; filename: string; size: number; created_at: number; status: 'draft' | 'published'; summary_status: 'not_started' | 'pending' | 'ready' | 'failed' }
const MiB = 1024 * 1024
const sizeLabel = (size: number) => size >= MiB ? `${(size / MiB).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB`
const message = (error: unknown) => error instanceof Error ? error.message : '请求失败，请重试。'
async function request(path: string, init?: RequestInit) {
  const response = await fetch(`/api/v1${path}`, { ...init, credentials: 'include' })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: unknown } | null
    throw new Error(response.status === 403 ? '没有管理权限，请使用管理员账号登录。' : typeof body?.detail === 'string' ? body.detail : '请求失败，请检查网络后重试。')
  }
  return response.status === 204 ? null : response.json()
}

function BatchUploadDialog({ onClose, onUploaded }: { onClose: () => void; onUploaded: (count: number) => void }) {
  const uploading = useRef(false)
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState<UploadPhase>('ready')
  function addFiles(incoming: File[]) {
    if (uploading.current) return
    const next = [...files]
    for (const file of incoming) {
      if (!next.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) next.push(file)
    }
    if (next.some((file) => !/\.(pdf|docx)$/i.test(file.name))) return setError('仅支持 PDF 和 DOCX 文件，请重新选择。')
    if (next.some((file) => file.size === 0)) return setError('文件不能为空。')
    setFiles(next)
    setError('')
    setPhase('ready')
  }
  async function upload() {
    if (uploading.current || !files.length) return
    uploading.current = true
    setBusy(true)
    setError('')
    setProgress(0)
    setPhase('uploading')
    try {
      const data = new FormData()
      files.forEach((file) => data.append('books', file))
      const result = await uploadForm<{ books: Book[] }>('/api/v1/admin/library/books', data, (value) => { setProgress(value); if (value === 100) setPhase('processing') })
      setPhase('completed')
      onUploaded(result.books.length)
      onClose()
    } catch (failure) { setError(message(failure)); setPhase('error') }
    finally { uploading.current = false; setBusy(false) }
  }
  return <AdminEditDialog title="批量上传书架文件" busy={busy} onClose={onClose}>
    <form className="admin-editor" aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void upload() }}>
      <div className="admin-editor-wide">
        <FileUploadCard title="选择书架文件" hint="支持 PDF、DOCX；可一次选择多个文件，上传后保存为草稿。" files={files} accept=".pdf,.docx" multiple disabled={busy} phase={phase} progress={progress}
          onFilesChange={addFiles} onFileRemove={(index) => { setFiles((current) => current.filter((_, position) => position !== index)); setError(''); setPhase('ready') }} />
      </div>
      {error && <p className="admin-dialog-error" role="alert">{error}</p>}
      <p className="library-upload-summary admin-editor-wide" role="status">{busy ? '正在上传并处理文件，请保持窗口打开…' : '上传后保存为草稿，发布后用户才能在书架看到。'}</p>
      <div className="admin-form-actions"><button type="button" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="admin-primary" disabled={busy || !files.length}>{busy ? '上传中…' : `上传${files.length ? ` ${files.length} 个文件` : ''}`}</button></div>
    </form>
  </AdminEditDialog>
}

export default function LibraryBookManager() {
  const [books, setBooks] = useState<Book[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState(false)
  const [publishing, setPublishing] = useState<string | null>(null)
  const publishingRef = useRef(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [summaryBatch, setSummaryBatch] = useState<BookSummaryBatch | null>(null)
  const [batchSubmitting, setBatchSubmitting] = useState(false)
  const [batchAttempt, setBatchAttempt] = useState(0)
  const batchSubmittingRef = useRef(false)
  const selectAll = useRef<HTMLInputElement>(null)
  const { sort, toggleSort } = useTableSort()
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try { setBooks(await request('/library/books?include_drafts=true') as Book[]) }
    catch (failure) { setError(message(failure)) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])
  useEffect(() => {
    const controller = new AbortController()
    void request('/admin/library/summary-batches', { signal: controller.signal })
      .then(async (data: { items: { id: string }[] }) => {
        if (!controller.signal.aborted && data.items[0]) {
          const batch = await wikiApi.bookSummaryBatch(data.items[0].id, controller.signal)
          if (!controller.signal.aborted) setSummaryBatch(batch)
        }
      }).catch(failure => { if (!controller.signal.aborted) setError(message(failure)) })
    return () => controller.abort()
  }, [])
  const batchId = summaryBatch?.id
  useEffect(() => {
    if (!batchId) return
    return startLibrarySummaryPoll({
      startedAt: Date.now(),
      load: async signal => {
        const batch = await wikiApi.bookSummaryBatch(batchId, signal)
        return { status: batch.items.some(isActiveAiJob) ? 'pending' : 'ready', batch }
      },
      onResult: ({ batch }) => {
        setSummaryBatch(batch)
        if (!batch.items.some(isActiveAiJob)) void load()
      },
      onError: failure => setError(`${failure.message}，批次会在后台继续，可刷新批次状态。`),
      onLimit: () => setNotice('批次仍在后台处理，可刷新批次状态查看进度。'),
    })
  }, [batchId, batchAttempt, load])
  async function generateSelectedSummaries() {
    if (batchSubmittingRef.current || !selected.size) return
    batchSubmittingRef.current = true
    setBatchSubmitting(true)
    setError('')
    try {
      // Set insertion order is the user's selection order, independent of table sorting.
      const bookIds = [...selected].filter(id => books.some(book => book.id === id && book.status === 'published'))
      if (!bookIds.length) return
      const batch = await wikiApi.createBookSummaryBatch(bookIds)
      setSummaryBatch(batch)
      setNotice(`已提交 ${bookIds.length} 份法规的 AI 总结，将按选择顺序处理；离开页面后仍会继续。`)
    } catch (failure) { setError(message(failure)) }
    finally { batchSubmittingRef.current = false; setBatchSubmitting(false) }
  }
  async function runBatch(action: 'publish' | 'unpublish' | 'delete', targets: Book[]) {
    if (publishingRef.current || !targets.length) return
    if (action === 'delete' && !window.confirm(`确定永久删除选中的 ${targets.length} 个法规文件吗？删除后无法恢复。`)) return
    publishingRef.current = true
    setError('')
    setNotice('')
    const succeeded = new Set<string>()
    const changed = new Map<string, Book>()
    const failures: string[] = []
    const actionLabel = action === 'publish' ? '发布' : action === 'unpublish' ? '下架' : '删除'
    try {
      for (const book of targets) {
        setPublishing(book.id)
        setNotice(`正在${actionLabel} ${succeeded.size + failures.length + 1} / ${targets.length} 个文件…`)
        try {
          const path = `/admin/library/books/${encodeURIComponent(book.id)}`
          const result = await request(action === 'delete' ? path : `${path}/${action}`, { method: action === 'delete' ? 'DELETE' : 'POST' }) as Book | null
          succeeded.add(book.id)
          if (result) changed.set(book.id, result)
        } catch (failure) { failures.push(`《${book.title}》：${message(failure)}`) }
      }
      setBooks((current) => action === 'delete'
        ? current.filter((book) => !succeeded.has(book.id))
        : current.map((book) => changed.get(book.id) ?? book))
      setSelected((current) => new Set([...current].filter((id) => !succeeded.has(id))))
      setNotice(`已${actionLabel} ${succeeded.size} 个文件。${failures.length ? ` ${failures.length} 个${actionLabel}失败，仍保持选中，可重试。` : ''}`)
      if (failures.length) setError(failures.join('；'))
    }
    finally { publishingRef.current = false; setPublishing(null) }
  }
  async function regenerateSummary(book: Book) {
    setError('')
    try {
      await request(`/admin/library/books/${encodeURIComponent(book.id)}/summary/regenerate`, { method: 'POST' })
      setBooks(current => current.map(item => item.id === book.id ? { ...item, summary_status: 'pending' } : item))
      setNotice(`《${book.title}》的 AI 总结已加入生成队列。`)
    } catch (failure) { setError(message(failure)) }
  }
  const filtered = books.filter((book) => `${book.title} ${book.filename}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const visible = sortTableRows(filtered, sort, (book, key) => {
    switch (key) {
      case 'title': return book.title
      case 'size': return book.size
      case 'uploaded': return book.created_at
      case 'status': return book.status
      case 'summary': return book.summary_status
      default: return null
    }
  })
  const selectedBooks = filtered.filter((book) => selected.has(book.id))
  const selectedDrafts = selectedBooks.filter((book) => book.status === 'draft')
  const selectedPublished = selectedBooks.filter((book) => book.status === 'published')
  const allSelected = filtered.length > 0 && selectedBooks.length === filtered.length
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selectedBooks.length > 0 && !allSelected
  }, [allSelected, selectedBooks.length])
  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(visible.map((book) => book.id)))
  }
  return <section className="admin-panel library-book-manager">
    <div className="admin-panel-title"><h2>法规书架文件</h2></div>
    <div className="admin-toolbar">
      <div className="library-toolbar-main"><label className="admin-search"><span className="sr-only">搜索书架文件</span><input value={query} disabled={publishing !== null} onChange={(event) => { setQuery(event.target.value); setSelected(new Set()) }} placeholder="搜索名称或文件名" /></label><button className="admin-primary" disabled={publishing !== null} onClick={() => { setNotice(''); setOpen(true) }}><Upload />批量上传</button></div>
      <button className="admin-primary" disabled={loading || publishing !== null || !selectedDrafts.length} onClick={() => void runBatch('publish', selectedDrafts)}>批量发布（{selectedDrafts.length}）</button>
      <button className="admin-primary" disabled={loading || publishing !== null || !selectedPublished.length} onClick={() => void runBatch('unpublish', selectedPublished)}>批量下架（{selectedPublished.length}）</button>
      <button className="admin-primary" disabled={loading || publishing !== null || batchSubmitting || !selectedPublished.length} onClick={() => void generateSelectedSummaries()}>{batchSubmitting ? '正在提交…' : `批量 AI 总结（${selectedPublished.length}）`}</button>
      <button className="admin-primary library-batch-delete" disabled={loading || publishing !== null || !selectedBooks.length} onClick={() => void runBatch('delete', selectedBooks)}>批量删除（{selectedBooks.length}）</button>
    </div>
    {summaryBatch && <section className="library-summary-batch" aria-label="AI 总结批次">
      <div><strong>AI 总结批次</strong><span>按选择顺序在后台处理 · 已完成 {summaryBatch.items.filter(item => item.status === 'succeeded').length}/{summaryBatch.items.length}</span><button type="button" onClick={() => setBatchAttempt(value => value + 1)}>刷新批次状态</button></div>
      <ol>{summaryBatch.items.map(item => <li key={`${item.position}-${item.bookId}`}><span>{books.find(book => book.id === item.bookId)?.title || '法规文件'}</span><span>{item.status === 'succeeded' ? '已完成' : item.status === 'failed' ? '失败，可重新选择提交' : item.status === 'cancelled' ? '已取消' : item.status === 'running' ? '生成中' : '等待处理'}</span></li>)}</ol>
    </section>}
    {notice && <p className="library-manager-notice" role="status">{notice}</p>}
    {error && <div className="library-manager-error" role="alert">{error}<button type="button" onClick={() => void load()} disabled={loading}>重新加载</button></div>}
    {loading ? <div className="admin-empty" role="status">正在加载书架文件…</div> : !filtered.length ? <div className="admin-empty"><strong>{query ? '没有匹配的书架文件' : error ? '书架暂时无法显示' : '尚未上传书架文件'}</strong><span>{query ? '请尝试其他名称。' : '点击“批量上传”添加 PDF 或 DOCX 文件。'}</span></div> : <>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr>
            <th scope="col" className="library-selection-cell"><label><input ref={selectAll} type="checkbox" aria-label="全选当前搜索结果" checked={allSelected} disabled={publishing !== null || !filtered.length} onChange={toggleAll} /></label></th>
            <SortableTableHeader label="文件名称" sortKey="title" sort={sort} onSort={toggleSort} />
            <SortableTableHeader label="大小" sortKey="size" sort={sort} onSort={toggleSort} />
            <SortableTableHeader label="上传时间" sortKey="uploaded" sort={sort} onSort={toggleSort} />
            <SortableTableHeader label="状态" sortKey="status" sort={sort} onSort={toggleSort} />
            <SortableTableHeader label="AI 总结" sortKey="summary" sort={sort} onSort={toggleSort} />
            <th scope="col">编辑</th>
          </tr></thead>
          <tbody>{visible.map((book) => <tr key={book.id}>
            <td className="library-selection-cell" data-label="选择"><label><input type="checkbox" aria-label={`选择 ${book.title}`} checked={selected.has(book.id)} disabled={publishing !== null} onChange={(event) => { const checked = event.target.checked; setSelected((current) => { const next = new Set(current); if (checked) next.add(book.id); else next.delete(book.id); return next }) }} /></label></td>
            <td data-label="文件名称"><span>{book.title}</span></td>
            <td data-label="大小">{sizeLabel(book.size)}</td>
            <td data-label="上传时间"><time className="ui-date" dateTime={formatDate(new Date(book.created_at * 1000))}>{formatDate(new Date(book.created_at * 1000))}</time></td>
            <td data-label="状态"><span className={`admin-status admin-status-${book.status === 'published' ? '已发布' : '草稿'}`}>{book.status === 'published' ? '已发布' : '草稿'}</span></td>
            <td data-label="AI 总结"><span className={`library-manager-summary-status${book.summary_status === 'ready' || book.summary_status === 'failed' ? ` admin-status library-manager-summary-status--${book.summary_status}` : ''}`}>{book.summary_status === 'ready' ? '已就绪' : book.summary_status === 'failed' ? '失败' : book.summary_status === 'pending' ? '生成中' : '未生成'}</span></td>
            <td data-label="编辑"><AdminRowActions label={book.title} disabled={publishing !== null} actions={[{ label: book.status === 'published' ? '下架' : '发布', onClick: () => void runBatch(book.status === 'published' ? 'unpublish' : 'publish', [book]) }, ...(book.status === 'published' && book.summary_status !== 'pending' ? [{ label: book.summary_status === 'ready' ? '重新生成 AI 总结' : '生成 AI 总结', onClick: () => void regenerateSummary(book) }] : []), { label: '删除', danger: true, onClick: () => void runBatch('delete', [book]) }]} /></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="library-selection-summary"><button type="button" className="library-mobile-select-all" disabled={publishing !== null} onClick={toggleAll}>{allSelected ? '取消全选' : '全选当前结果'}</button><p className="admin-table-selection-summary" role="status">已选 {selectedBooks.length} / {filtered.length} 个文件（草稿 {selectedDrafts.length}，已发布 {selectedPublished.length}）</p></div>
    </>}
    {open && <BatchUploadDialog onClose={() => setOpen(false)} onUploaded={(count) => { setNotice(`已上传 ${count} 个文件，保存为草稿。发布后将在用户书架展示。`); void load() }} />}
  </section>
}
