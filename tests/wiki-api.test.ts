import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SseParser, wikiApi, WikiApiError } from '../src/lib/wiki-api.ts'

test('SSE accepts fragmented CRLF, comments, multiline data', () => {
  const events: unknown[] = []
  const parser = new SseParser((event, data) => events.push({ event, data }))
  for (const char of ': heartbeat\r\nevent: agent\r\ndata: first\r\ndata: second\r\n\r\n') parser.feed(char)
  assert.deepEqual(events, [{ event: 'agent', data: 'first\nsecond' }])
})

function mockStream(text: string) {
  const bytes = new TextEncoder().encode(text)
  return new Response(new ReadableStream({ start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
    controller.close()
  } }), { headers: { 'Content-Type': 'text/event-stream' } })
}
test('stream preserves UTF-8 and authoritative final answer and references', async (t) => {
  const refs = [{ title: '法规', path: 'wiki/law.md', kind: 'wiki', knowledgeContext: { outgoingLinks: ['wiki/other.md'], linkCount: 1 } }]
  let requestBody: Record<string, unknown> = {}
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requestBody = JSON.parse(init.body)
    return mockStream(`event: meta\ndata: {"projectId":"p","sessionId":"s","runId":"r"}\n\nevent: agent\ndata: {"type":"messageDelta","text":"你好"}\n\nevent: done\ndata: ${JSON.stringify({ projectId: 'p', sessionId: 's', message: { content: '你好，完整回答' }, references: refs })}\n\n`)
  })
  const events: unknown[] = []
  const result = await wikiApi.streamChat('p', { message: '问题' }, (event) => events.push(event))
  assert.equal(result.message.content, '你好，完整回答')
  assert.deepEqual(result.references, refs)
  assert.ok(events.some((event) => (event as {text?:string}).text === '你好'))
  assert.equal(requestBody.historyExplicit, true)
  assert.equal(requestBody.persistSession, false)
})
test('stream rejects truncated responses and terminal errors', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => mockStream('event: agent\ndata: {"type":"messageDelta","text":"partial"}\n\n'))
  await assert.rejects(wikiApi.streamChat('p', { message: 'q' }, () => {}), /提前断开/)
  t.mock.method(globalThis, 'fetch', async () => mockStream('event: error\ndata: {"error":"failed"}\n\n'))
  await assert.rejects(wikiApi.streamChat('p', { message: 'q' }, () => {}), /failed/)
})
test('cancelled and network abort are distinguishable from errors', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => mockStream('event: cancelled\ndata: {"error":"Agent turn cancelled"}\n\n'))
  await assert.rejects(wikiApi.streamChat('p', { message: 'q' }, () => {}), { name: 'AbortError' })
  const controller = new AbortController(); controller.abort()
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('aborted') })
  await assert.rejects(wikiApi.streamChat('p', { message: 'q' }, () => {}, controller.signal), { name: 'AbortError' })
})
test('HTTP auth errors expose status and encode source paths', async (t) => {
  let seenUrl = ''
  t.mock.method(globalThis, 'fetch', async (url) => { seenUrl = String(url); return new Response('{}', { status: 401 }) })
  await assert.rejects(wikiApi.fileContent('p', 'wiki/a #中.md'), (error: unknown) => error instanceof WikiApiError && error.status === 401)
  assert.equal(new URL(seenUrl, 'http://localhost').searchParams.get('path'), 'wiki/a #中.md')
})
