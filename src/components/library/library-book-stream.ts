import type { LibraryCoverage, LibrarySource } from './library-evidence'

export type LibraryBookStreamEvent =
  | { type: 'status' | 'delta' | 'error'; content: string }
  | { type: 'done'; id: number; question_id: number; content: string; sources: LibrarySource[]; coverage: LibraryCoverage[]; source_scope: string | null }

export async function readLibraryBookStream(response: Response, onEvent: (event: LibraryBookStreamEvent) => void): Promise<void> {
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string } | null
    throw new Error(body?.detail || '法规问答失败')
  }
  if (!response.body) throw new Error('浏览器无法接收流式回答')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let completed = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      let boundary = /\r?\n\r?\n/.exec(buffer)
      while (boundary) {
        const block = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (data) {
          const event = JSON.parse(data) as LibraryBookStreamEvent
          if (event.type === 'error') throw new Error(event.content || '法规问答失败')
          if (event.type === 'done') {
            onEvent({ ...event, sources: event.sources ?? [], coverage: event.coverage ?? [], source_scope: event.source_scope ?? null })
            completed = true
            break
          }
          onEvent(event)
        }
        boundary = /\r?\n\r?\n/.exec(buffer)
      }
      if (done || completed) break
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  if (!completed) throw new Error('回答连接中断，请重试')
}
