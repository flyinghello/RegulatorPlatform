import { useEffect, useRef, useState } from 'react'
import { BookOpen, X } from 'lucide-react'
import { wikiApi, type LibraryDocument, type WikiReference } from '../../lib/wiki-api'
import { LibraryMarkdown } from './LibraryMarkdown'

export function SourceDrawer({ reference, onClose }: {
  reference: WikiReference; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [libraryDocument, setLibraryDocument] = useState<LibraryDocument | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const referenceError = !reference.id || !reference.version ? '这条引用缺少可验证的资料版本，无法安全打开原文。' : ''
  const displayError = referenceError || error
  useEffect(() => {
    const element = dialog.current
    const previous = document.activeElement as HTMLElement | null
    element?.showModal()
    return () => { element?.close(); previous?.focus() }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    if (!reference.id || !reference.version) return () => controller.abort()
    wikiApi.document(reference.id, reference.version, controller.signal).then((file) => {
      if (!controller.signal.aborted) setLibraryDocument(file)
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '原文读取失败')
    })
    return () => controller.abort()
  }, [reference.id, reference.version, attempt])
  const content = libraryDocument?.content ?? null
  const isMarkdown = Boolean(content?.match(/^\uFEFF?---\r?\n/))
  const frontmatter = isMarkdown ? content?.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/) : null
  const body = frontmatter && content ? content.slice(frontmatter[0].length) : content
  return <dialog className="library-source-drawer" ref={dialog} aria-labelledby="library-source-title" onCancel={(event) => { event.preventDefault(); onClose() }} onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="library-source-panel">
      <header><div><span><BookOpen size={15} />引用原文</span><h2 id="library-source-title">{reference.title}</h2></div><button autoFocus onClick={onClose} aria-label="关闭原文"><X size={20} /></button></header>
      <p className="library-source-path">{reference.issuer && `${reference.issuer} · `}{reference.version ? `版本 ${reference.version}` : '版本信息不可用'}{reference.locator && ` · ${reference.locator}`}</p>
      <div className="library-source-body">
        {displayError ? <div className="library-error" role="alert"><strong>暂时无法读取原文</strong><p>{displayError}</p><p>原文仅在当前账号获授权且资料版本有效时提供。</p><button onClick={() => { setError(''); setLibraryDocument(null); setAttempt((value) => value + 1) }}>重试读取</button></div>
          : content === null ? <p role="status">正在读取原文…</p>
          : content === '' ? <p>这个文件暂无内容。</p>
          : isMarkdown ? <>{frontmatter && <details className="library-source-metadata"><summary>文档信息</summary><pre>{frontmatter[1]}</pre></details>}<LibraryMarkdown content={body || ''} /></> : <pre className="library-plain-source">{content}</pre>}
      </div>
    </div>
  </dialog>
}
