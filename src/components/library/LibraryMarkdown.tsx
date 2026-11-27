import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { WikiReference } from '../../lib/wiki-api'
import { remarkLibrarySources } from './library-evidence'
import type { LibrarySource } from './library-evidence'

const plugins = [remarkGfm]
export function LibraryMarkdown({ content, references = [], onOpen, sources = [], onOpenSource, localFilesOnly = false }: {
  localFilesOnly?: boolean; content: string; references?: WikiReference[]; onOpen?: (reference: WikiReference) => void
  sources?: LibrarySource[]; onOpenSource?: (source: LibrarySource) => void
}) {
  const markdown = content.replace(/\[\[([^\]\n]+)\]\]/g, (_, title: string) => {
    const [target, label] = title.split('|')
    return `[${(label || target).replace(/[[\]]/g, '')}](#wiki-reference=${encodeURIComponent(target)})`
  })
  return <div className="library-markdown"><ReactMarkdown remarkPlugins={sources.length ? [...plugins, [remarkLibrarySources, { sourceIds: sources.map(source => source.id) }]] : plugins} skipHtml components={{
    a: ({ href, children }) => {
      const source = href?.startsWith('#library-source=') ? sources.find(item => item.id === href.slice(16)) : undefined
      if (source && onOpenSource) return <button type="button" className="library-inline-reference library-inline-source-reference" aria-label={`核对引用 ${source.id}：${source.title}`} onClick={() => onOpenSource(source)}>{children}</button>
      let title: string | undefined
      try { title = href?.startsWith('#wiki-reference=') ? decodeURIComponent(href.slice(16)) : undefined }
      catch { return <span>{children}</span> }
      const matches = references.filter((reference) => title ? reference.title === title : reference.path === href)
      if (matches.length === 1 && onOpen) return <button type="button" className="library-inline-reference" onClick={() => onOpen(matches[0])}>{children}</button>
      if (localFilesOnly && href && (/^\/api\/v1\/library\/books\/[\w%.-]+\/(?:view(?:#page=[1-9]\d*)?|file)$/.test(href) || /^\/\?evidence=[\w%.-]+&chunk=[1-9]\d*$/.test(href))) {
        return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
      }
      if (!localFilesOnly && href && /^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
      return <span>{children}</span>
    },
    img: ({ alt }) => <span className="library-image-note">[图片：{alt || '未提供说明'}]</span>,
  }}>{markdown}</ReactMarkdown></div>
}
