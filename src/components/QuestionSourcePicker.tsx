import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, FileText, Search } from 'lucide-react'
import { AdminEditDialog } from './ui/AdminEditDialog'
import { SortableTableHeader } from './ui/SortableTableHeader'
import type { TableSortState } from './ui/table-sort'
import { formatDate } from '../lib/date-ui'
import './question-source-picker.css'

export type QuestionSourceBook = {
  id: string
  title: string
  filename: string
  content_type: string
  size: number
  created_at: number
}

export type QuestionSourcePage = {
  items: QuestionSourceBook[]
  total: number
  page: number
  page_size: number
}

const PAGE_SIZE = 20
const MiB = 1024 * 1024
const sizeLabel = (size: number) => size >= MiB ? `${(size / MiB).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB`

function SourceBookList({ selectedId, onSelect, onClose }: {
  selectedId: string
  onSelect: (book: QuestionSourceBook) => void
  onClose: () => void
}) {
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<TableSortState>({ key: 'uploaded', direction: 'desc' })
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<QuestionSourceBook[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => { search.current?.focus() }, [])
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        q: query.trim(), sort: sort?.key ?? 'uploaded', direction: sort?.direction ?? 'desc',
        page: String(page), page_size: String(PAGE_SIZE),
      })
      void fetch(`/api/v1/admin/question-source-books?${params}`, { credentials: 'include', signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) {
            const body = await response.json().catch(() => null) as { detail?: unknown } | null
            throw new Error(response.status === 403 ? '没有题库管理权限。' : typeof body?.detail === 'string' ? body.detail : '资料加载失败，请重试。')
          }
          return response.json() as Promise<QuestionSourcePage>
        })
        .then((result) => {
          if (controller.signal.aborted) return
          setRows(result.items)
          setTotal(result.total)
          setError('')
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted) return
          setRows([])
          setTotal(0)
          setError(failure instanceof Error ? failure.message : '资料加载失败，请重试。')
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, query ? 220 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, sort, page, retry])

  function updateQuery(value: string) {
    setQuery(value)
    setPage(1)
    setRows([])
    setLoading(true)
  }
  function toggleSort(key: string) {
    setSort((current) => ({ key, direction: current?.key === key && current.direction === 'asc' ? 'desc' : 'asc' }))
    setPage(1)
    setRows([])
    setLoading(true)
  }
  function changePage(next: number) {
    setPage(next)
    setRows([])
    setLoading(true)
  }
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return createPortal(<AdminEditDialog title="选择出题资料" wide className="question-source-picker__dialog" onClose={onClose}>
    <div className="question-source-picker__body">
      <p className="question-source-picker__hint">仅显示已发布的法规文件。可按名称或文件名搜索。</p>
      <label className="question-source-picker__search"><Search aria-hidden="true" /><input ref={search} type="search" value={query} onChange={(event) => updateQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} placeholder="搜索法规名称或文件名" aria-label="搜索出题资料" /></label>
      {loading ? <p className="question-source-picker__empty" role="status">正在加载资料…</p>
        : error ? <div className="question-source-picker__empty" role="alert">{error}<button type="button" onClick={() => { setLoading(true); setRetry((value) => value + 1) }}>重试</button></div>
          : !rows.length ? <p className="question-source-picker__empty">{query.trim() ? '没有匹配的已发布资料，请换个关键词。' : '暂无已发布资料，请先在法规资料库发布文件。'}</p>
            : <div className="admin-table-wrap question-source-picker__table-wrap"><table className="admin-table question-source-picker__table"><thead><tr>
              <SortableTableHeader label="文件名称" sortKey="title" sort={sort} onSort={toggleSort} />
              <SortableTableHeader label="大小" sortKey="size" sort={sort} onSort={toggleSort} />
              <SortableTableHeader label="上传时间" sortKey="uploaded" sort={sort} onSort={toggleSort} />
              <th scope="col">操作</th>
            </tr></thead><tbody>{rows.map((book) => <tr key={book.id} className={book.id === selectedId ? 'is-selected' : undefined}>
              <td data-label="文件名称"><strong>{book.title}</strong></td>
              <td data-label="大小">{sizeLabel(book.size)}</td>
              <td data-label="上传时间"><time dateTime={new Date(book.created_at * 1000).toISOString()}>{formatDate(new Date(book.created_at * 1000))}</time></td>
              <td data-label="操作"><button type="button" className="question-source-picker__choose" aria-label={`选择出题资料：${book.title}`} onClick={() => onSelect(book)}>{book.id === selectedId ? '已选择' : '选择'}</button></td>
            </tr>)}</tbody></table></div>}
      <footer className="question-source-picker__footer"><span role="status">{loading ? '正在加载…' : `共 ${total} 份 · 第 ${page} / ${pageCount} 页`}</span><div><button type="button" disabled={loading || page <= 1} onClick={() => changePage(page - 1)}>上一页</button><button type="button" disabled={loading || page >= pageCount} onClick={() => changePage(page + 1)}>下一页</button></div></footer>
    </div>
  </AdminEditDialog>, document.body)
}

export function QuestionSourcePicker({ value, disabled, onChange }: {
  value: QuestionSourceBook | null
  disabled?: boolean
  onChange: (book: QuestionSourceBook) => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  function close() {
    setOpen(false)
    window.requestAnimationFrame(() => trigger.current?.focus())
  }
  return <>
    <button ref={trigger} type="button" className="question-source-picker__trigger" aria-label={value ? `出题资料：${value.title}，点击更换` : '选择出题资料'} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => setOpen(true)}>
      <FileText aria-hidden="true" /><span>{value?.title ?? '选择已发布资料'}</span><ChevronDown aria-hidden="true" />
    </button>
    {open && <SourceBookList selectedId={value?.id ?? ''} onSelect={(book) => { onChange(book); close() }} onClose={close} />}
  </>
}
