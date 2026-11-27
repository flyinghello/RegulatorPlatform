import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isActiveAiJob, wikiApi } from '../../lib/wiki-api.ts'

function mockApi(context, respond) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), ...init, body: init.body ? JSON.parse(init.body) : undefined })
    return Response.json(respond(String(url), init))
  }
  context.after(() => { globalThis.fetch = original })
  return calls
}

test('durable conversation submission and cancellation never use the legacy streaming endpoint', async context => {
  const calls = mockApi(context, () => ({ job_id: 'job-1', status: 'queued' }))
  assert.equal(await wikiApi.submitMessageJob('thread/1', '如何执行？', 'stable-request'), 'job-1')
  await wikiApi.cancelJob('job-1')
  assert.equal(calls[0].url, '/api/v1/conversations/thread%2F1/message-jobs')
  assert.deepEqual(calls[0].body, { content: '如何执行？', mode: 'library', idempotency_key: 'stable-request' })
  assert.equal(calls[0].credentials, 'include')
  assert.equal(calls[1].url, '/api/v1/ai-jobs/job-1/cancel')
  assert.equal(calls[1].method, 'POST')
})

test('book question keeps all selected documents when handed to the background worker', async context => {
  const calls = mockApi(context, () => ({ job_id: 'book-job' }))
  assert.equal(await wikiApi.submitBookChatJob('book/1', '比较两份文件', ['second', 'third'], 'key'), 'book-job')
  assert.equal(calls[0].url, '/api/v1/library/books/book%2F1/chat/jobs')
  assert.deepEqual(calls[0].body, { message: '比较两份文件', related_book_ids: ['second', 'third'], idempotency_key: 'key' })
})

test('restoring jobs retains full-text evidence and sorts newest first', async context => {
  const evidence = { sources: [{ id: 'D1C1', book_id: 'book', ordinal: 1 }], coverage: [{ book_id: 'book', mode: 'full', total_chunks: 20, used_chunks: 20 }], source_scope: 'full text' }
  const calls = mockApi(context, () => ({ items: [
    { id: 'old', kind: 'book_summary_private', status: 'failed', created_at: 1 },
    { id: 'new', kind: 'library_book_chat', status: 'succeeded', book_id: 'book', created_at: 2, result: { content: '回答 [D1C1]', ...evidence } },
  ] }))
  const jobs = await wikiApi.jobs({ bookId: 'book' })
  assert.equal(calls[0].url, '/api/v1/ai-jobs?book_id=book')
  assert.equal(jobs[0].id, 'new')
  assert.equal(jobs[0].result.content, '回答 [D1C1]')
  assert.deepEqual(jobs[0].result.sources, evidence.sources)
  assert.deepEqual(jobs[0].result.coverage, evidence.coverage)
  assert.equal(jobs[0].result.source_scope, evidence.source_scope)
  assert.equal(isActiveAiJob({ status: 'running' }), true)
  assert.equal(isActiveAiJob(jobs[0]), false)
})

test('private summaries and ordered batches preserve their distinct submission contracts', async context => {
  const calls = mockApi(context, url => url.endsWith('/summary-batches') ? { id: 'batch', items: [
    { id: 'second-job', book_id: 'second', batch_position: 1, status: 'queued' },
    { id: 'first-job', book_id: 'first', batch_position: 0, status: 'succeeded' },
  ] } : { job_id: 'private-job' })
  await wikiApi.createPrivateBookSummary('book', '重点说明执行步骤', 'private-key')
  const batch = await wikiApi.createBookSummaryBatch(['first', 'second'])
  assert.equal(calls[0].url, '/api/v1/library/books/book/summary-jobs/private')
  assert.deepEqual(calls[0].body, { supplemental_information: '重点说明执行步骤', idempotency_key: 'private-key' })
  assert.deepEqual(calls[1].body, { book_ids: ['first', 'second'] })
  assert.deepEqual(batch.items.map(item => item.bookId), ['first', 'second'])
  assert.deepEqual(batch.items.map(item => item.jobId), ['first-job', 'second-job'])
})

test('the first shared summary uses a canonical background job without private requirements', async context => {
  const calls = mockApi(context, () => ({ job_id: 'first-shared-summary', status: 'queued' }))
  assert.equal(await wikiApi.createBookSummary('book/first', 'first-key'), 'first-shared-summary')
  assert.equal(calls[0].url, '/api/v1/library/books/book%2Ffirst/summary-jobs')
  assert.deepEqual(calls[0].body, { idempotency_key: 'first-key' })
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].credentials, 'include')
})
