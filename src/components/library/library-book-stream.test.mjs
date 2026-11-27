import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readLibraryBookStream } from './library-book-stream.ts'

function responseFromChunks(chunks) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } })
}

test('decodes fragmented UTF-8 stream events and completes on done', async () => {
  const bytes = new TextEncoder().encode('data: {"type":"status","content":"思考中"}\n\ndata: {"type":"delta","content":"法规"}\n\ndata: {"type":"done","id":2,"question_id":1,"content":"法规"}\n\n')
  const events = []
  await readLibraryBookStream(responseFromChunks([bytes.slice(0, 36), bytes.slice(36, 53), bytes.slice(53)]), event => events.push(event))
  assert.deepEqual(events.map(event => event.type), ['status', 'delta', 'done'])
  assert.equal(events[1].content, '法规')
})

test('rejects an interrupted answer without a done event', async () => {
  const events = []
  await assert.rejects(readLibraryBookStream(responseFromChunks([new TextEncoder().encode('data: {"type":"delta","content":"部分"}\n\n')]), event => events.push(event)), /连接中断/)
  assert.equal(events.length, 1)
})

test('normalizes legacy done events without evidence fields', async () => {
  const events = []
  await readLibraryBookStream(responseFromChunks([new TextEncoder().encode('data: {"type":"done","id":2,"question_id":1,"content":"旧回答"}\n\n')]), event => events.push(event))
  assert.deepEqual(events[0], {
    type: 'done', id: 2, question_id: 1, content: '旧回答', sources: [], coverage: [], source_scope: null,
  })
})

test('retains source versions and per-file coverage in the completed answer', async () => {
  const source = { id: 'D1C3', book_id: 'book-1', title: '法规', version: 'a'.repeat(64), ordinal: 3, heading: '第十二条', page_start: 2, page_end: 3, excerpt: '可核对的原文', content_type: 'application/pdf' }
  const coverage = { book_id: 'book-1', title: '法规', total_chunks: 40, used_chunks: 4, mode: 'retrieval', warnings: ['第 4 页未提取到正文'] }
  const event = { type: 'done', id: 4, question_id: 3, content: '回答 [D1C3]', sources: [source], coverage: [coverage], source_scope: '按问题检索的相关正文；不代表全文审阅' }
  const events = []
  await readLibraryBookStream(responseFromChunks([new TextEncoder().encode(`data: ${JSON.stringify(event)}\r\n\r\n`)]), item => events.push(item))
  assert.deepEqual(events, [event])
})

test('stops processing immediately at done even when later events share the frame', async () => {
  const events = []
  const frame = 'data: {"type":"done","id":2,"question_id":1,"content":"完整回答"}\n\ndata: {"type":"delta","content":"多余内容"}\n\n'
  await readLibraryBookStream(responseFromChunks([new TextEncoder().encode(frame)]), event => events.push(event))
  assert.deepEqual(events.map(event => event.type), ['done'])
})
