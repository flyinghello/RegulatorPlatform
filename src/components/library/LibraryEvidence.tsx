import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, ExternalLink, RefreshCw } from 'lucide-react'
import { LibraryMarkdown } from './LibraryMarkdown'
import { libraryCoverageLabel, libraryOriginalFileUrl, librarySourceUrl } from './library-evidence'
import type { LibraryCoverage, LibrarySource } from './library-evidence'
import './library-evidence.css'

const noSources: LibrarySource[] = []
const noCoverage: LibraryCoverage[] = []
type SourceText = { text: string; heading: string; page_start: number | null; page_end: number | null }
type SourceDetail = { key: string; result?: SourceText; error?: string }

function pageLabel(start: number | null, end: number | null) {
  if (!start) return '原文件未提供固定页码'
  return end && end !== start ? `第 ${start}–${end} 页` : `第 ${start} 页`
}

export function LibraryEvidence({ content, sources = noSources, coverage = noCoverage, sourceScope }: {
  content: string
  sources?: LibrarySource[]
  coverage?: LibraryCoverage[]
  sourceScope?: string | null
}) {
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<SourceDetail | null>(null)
  const [retryAttempt, setRetryAttempt] = useState(0)
  const sourceButtons = useRef(new Map<string, HTMLButtonElement>())
  const listId = useId()
  const selectedSource = sources.find(source => source.id === selectedId)

  useEffect(() => {
    if (!selectedSource || !sourcesOpen) return
    const controller = new AbortController()
    const key = librarySourceUrl(selectedSource)
    const button = sourceButtons.current.get(selectedSource.id)
    button?.scrollIntoView({ block: 'nearest' })
    button?.focus({ preventScroll: true })
    const timer = window.setTimeout(() => {
      controller.abort()
      setDetail({ key, error: '读取引用原文超时，请重试。' })
    }, 15_000)
    void fetch(key, { credentials: 'include', signal: controller.signal })
      .then(async response => {
        if (!response.ok) {
          const data = await response.json().catch(() => null) as { detail?: string } | null
          throw new Error(data?.detail || '无法读取引用原文')
        }
        const result = await response.json() as SourceText
        if (typeof result.text !== 'string') throw new Error('引用原文格式不完整，请重试。')
        if (!controller.signal.aborted) setDetail({ key, result })
      })
      .catch(error => {
        if (!controller.signal.aborted) setDetail({ key, error: error instanceof Error ? error.message : '无法读取引用原文' })
      })
      .finally(() => window.clearTimeout(timer))
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [selectedSource, sourcesOpen, retryAttempt])

  function openSource(source: LibrarySource) {
    setSourcesOpen(true)
    if (selectedId !== source.id || !sourcesOpen) setDetail(null)
    setSelectedId(source.id)
    const button = sourceButtons.current.get(source.id)
    button?.scrollIntoView({ block: 'nearest' })
    button?.focus({ preventScroll: true })
  }

  return <section className="library-document-evidence" aria-label="分析内容与原文依据">
    {coverage.length ? <div className="library-document-evidence__coverage" aria-label="文件覆盖范围">
      <div className="library-document-evidence__coverage-heading"><strong>分析范围</strong><span>已分析 {coverage.filter(item => item.used_chunks > 0).length}/{coverage.length} 个文件</span></div>
      <ul>{coverage.map(item => <li key={item.book_id}>
        <strong className="library-document-evidence__file-title">{item.title}</strong>
        <p className="library-document-evidence__mode">{libraryCoverageLabel(item)}</p>
        <p className="library-document-evidence__meta">已用 {item.used_chunks}/{item.total_chunks} 个解析段落{!item.used_chunks ? '；未检索到相关段落，不能据此认定原文没有规定。' : ''}</p>
        {item.warnings.length > 0 && <div className="library-document-evidence__warnings"><strong>解析提示</strong><ul>{item.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div>}
      </li>)}</ul>
    </div> : <p className="library-document-evidence__legacy">此历史结果未记录可核对的覆盖范围{sourceScope ? `（原范围说明：${sourceScope}）` : ''}。</p>}
    <LibraryMarkdown content={content} sources={sources} onOpenSource={openSource} />
    {sources.length ? <div className="library-document-evidence__references">
      <button type="button" className="library-document-evidence__toggle" aria-expanded={sourcesOpen} aria-controls={listId} onClick={() => { setSourcesOpen(value => !value); setSelectedId(null) }}>
        <span>引用原文（{sources.length}）</span>{sourcesOpen ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
      </button>
      {sourcesOpen && <ol id={listId} className="library-document-evidence__sources">{sources.map(source => {
        const expanded = selectedId === source.id
        const sourceDetail = detail?.key === librarySourceUrl(source) ? detail : null
        const sourceId = `${listId}-${source.id}`
        return <li key={source.id} className={expanded ? 'is-expanded' : undefined}>
          <button type="button" ref={element => { if (element) sourceButtons.current.set(source.id, element); else sourceButtons.current.delete(source.id) }} className="library-document-evidence__source-toggle" aria-expanded={expanded} aria-controls={sourceId} onClick={() => { setDetail(null); setSelectedId(expanded ? null : source.id) }}>
            <span className="library-document-evidence__source-id">[{source.id}]</span>
            <span className="library-document-evidence__source-heading"><strong>{source.title}</strong><span>{source.heading || '正文段落'} · {pageLabel(source.page_start, source.page_end)}</span></span>
            {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          </button>
          {expanded && <div id={sourceId} className="library-document-evidence__source-body">
            <details className="library-document-evidence__version"><summary>内容版本：{source.version.slice(0, 12)}</summary><code>{source.version}</code></details>
            <p className="library-document-evidence__meta">原文摘录</p><p className="library-document-evidence__excerpt">{source.excerpt}</p>
            {sourceDetail?.error ? <div className="library-document-evidence__error" role="alert"><p>{sourceDetail.error}</p><button type="button" onClick={() => { setDetail(null); setRetryAttempt(value => value + 1) }}><RefreshCw size={14} aria-hidden="true" />重试读取原文</button></div>
              : sourceDetail?.result ? <div className="library-document-evidence__full-text"><p className="library-document-evidence__meta">完整引用原文 · {sourceDetail.result.heading || source.heading || '正文段落'} · {pageLabel(sourceDetail.result.page_start, sourceDetail.result.page_end)}</p><pre tabIndex={0}>{sourceDetail.result.text}</pre></div>
                : <p className="library-document-evidence__status" role="status">正在读取完整引用原文…</p>}
            <a className="library-document-evidence__file-link" href={libraryOriginalFileUrl(source)} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" />{source.content_type === 'application/pdf' ? '在新页打开原文件' : '下载 DOCX 原文件'}</a>
          </div>}
        </li>
      })}</ol>}
    </div> : <p className="library-document-evidence__legacy">{coverage.length ? '本次结果未提供段落引用，请核对原文件。' : '旧版内容仍可阅读，请以原文件核对具体要求。'}</p>}
  </section>
}
