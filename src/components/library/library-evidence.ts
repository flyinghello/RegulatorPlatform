export type LibrarySource = {
  id: string
  book_id: string
  title: string
  version: string
  ordinal: number
  heading: string
  page_start: number | null
  page_end: number | null
  excerpt: string
  content_type: string
}

export type LibraryCoverage = {
  book_id: string
  title: string
  total_chunks: number
  used_chunks: number
  mode: 'full' | 'retrieval'
  warnings: string[]
}

export type LibraryEvidenceFields = {
  sources?: LibrarySource[]
  coverage?: LibraryCoverage[]
  source_scope?: string | null
}

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] }

// Work on parsed text nodes so citations in code, URLs and existing links stay intact.
export function remarkLibrarySources({ sourceIds = [] }: { sourceIds?: readonly string[] } = {}) {
  const known = new Set(sourceIds)
  return (tree: MarkdownNode) => {
    function visit(node: MarkdownNode) {
      if (!node.children || ['link', 'linkReference', 'image', 'imageReference', 'code', 'inlineCode'].includes(node.type)) return
      node.children = node.children.flatMap(child => {
        if (child.type !== 'text' || !child.value) { visit(child); return [child] }
        const value = child.value
        const parts: MarkdownNode[] = []
        let offset = 0
        for (const match of value.matchAll(/\[(D\d+C\d+)\]/g)) {
          if (!known.has(match[1])) continue
          const index = match.index!
          if (index > offset) parts.push({ type: 'text', value: value.slice(offset, index) })
          parts.push({ type: 'link', url: `#library-source=${match[1]}`, children: [{ type: 'text', value: match[0] }] })
          offset = index + match[0].length
        }
        if (!offset) return [child]
        if (offset < value.length) parts.push({ type: 'text', value: value.slice(offset) })
        return parts
      })
    }
    visit(tree)
  }
}

export function libraryCoverageLabel(coverage: Pick<LibraryCoverage, 'mode' | 'warnings' | 'used_chunks' | 'total_chunks'>) {
  if (coverage.mode === 'retrieval') return '相关段落检索（非全文审阅）'
  if (coverage.warnings.length || !coverage.total_chunks || coverage.used_chunks !== coverage.total_chunks) return '已解析文本分析（非完整原文）'
  return '全文分析'
}

export function librarySourceUrl(source: Pick<LibrarySource, 'book_id' | 'ordinal' | 'version'>) {
  return `/api/v1/library/books/${encodeURIComponent(source.book_id)}/sources/${source.ordinal}?version=${encodeURIComponent(source.version)}`
}

export function libraryOriginalFileUrl(source: Pick<LibrarySource, 'book_id' | 'content_type' | 'page_start'>) {
  const base = `/api/v1/library/books/${encodeURIComponent(source.book_id)}`
  return source.content_type === 'application/pdf' ? `${base}/view${source.page_start ? `#page=${source.page_start}` : ''}` : `${base}/file`
}
