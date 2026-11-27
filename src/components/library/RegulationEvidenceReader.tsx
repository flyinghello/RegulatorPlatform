import { useEffect, useState } from 'react'
import PdfReader from './PdfReader'
import './library-chat.css'

type Evidence = { title: string; page_start: number | null; page_end: number | null; text: string }

export default function RegulationEvidenceReader({ bookId, ordinal }: { bookId: string; ordinal: number }) {
  const [evidence, setEvidence] = useState<Evidence>()
  const [error, setError] = useState(false)
  const url = `/api/v1/library/books/${encodeURIComponent(bookId)}`
  useEffect(() => {
    const controller = new AbortController()
    void fetch(`${url}/retrieved-chunks/${ordinal}`, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Cannot load evidence')
        return response.json() as Promise<Evidence>
      })
      .then(setEvidence)
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [url, ordinal])
  return <main className="regulation-evidence-reader">
    <header>
      <h1>{evidence?.title ?? '法规原文'}</h1>
      <a href={`${url}/view${evidence?.page_start ? `#page=${evidence.page_start}` : ''}`}>打开原文件</a>
    </header>
    {error ? <p role="alert">无法加载引用片段。请确认已登录，且法规仍可访问。</p>
      : evidence ? <>
        <details><summary>检索命中的原文片段</summary><p>{evidence.text}</p></details>
        <PdfReader url={`${url}/view`} title={evidence.title} highlight={evidence} />
      </> : <p role="status">正在载入引用片段…</p>}
  </main>
}
