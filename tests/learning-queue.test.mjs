import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../src/features/learning/learning-queue.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
let nextId = 0
const context = { exports: {}, require: () => ({ createClientId: () => `id-${++nextId}` }), AbortController, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {} }
vm.runInNewContext(compiled, context)
const { createLearningQueue } = context.exports
const payload = { course_version: 1, duration_ms: 100000, media_from_ms: 0, media_to_ms: 5000, elapsed_ms: 5000 }
test('flush includes events enqueued while a request is in flight', async () => {
  let release
  const blocked = new Promise(resolve => { release = resolve })
  const calls = []
  const queue = createLearningQueue('A', { storage: storage(), fetch: async (_, args) => {
    const body = JSON.parse(args.body)
    calls.push(body.event_id)
    if (calls.length === 1) await blocked
    return { ok: true, json: async () => ({ ...body, accepted: true }) }
  } })
  queue.enqueue('course', payload)
  queue.start()
  queue.enqueue('course', { ...payload, media_from_ms: 5000, media_to_ms: 10000 })
  release()
  await queue.flush()
  queue.stop()
  assert.equal(calls.length, 2)
  assert.equal(queue.pendingCount(), 0)
})
function storage() {
  const map = new Map()
  return { get length() { return map.size }, key: index => [...map.keys()][index] ?? null,
    getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) }
}
test('failed requests survive recreation with identical ID and duplicate acknowledgment clears queue', async () => {
  const disk = storage()
  let firstId
  const first = createLearningQueue('A', { storage: disk, fetch: async (_, args) => { firstId = JSON.parse(args.body).event_id; throw Error('offline') } })
  first.enqueue('course', payload); first.start(); await first.flush(); first.stop()
  assert.equal(first.pendingCount(), 1)
  const second = createLearningQueue('A', { storage: disk, fetch: async (_, args) => {
    const body = JSON.parse(args.body); assert.equal(body.event_id, firstId)
    return { ok: true, json: async () => ({ ...body, duplicate: true }) }
  } })
  second.start(); await second.flush(); second.stop()
  assert.equal(second.pendingCount(), 0)
})
test('account queues remain isolated and mismatched acknowledgment retains events', async () => {
  const disk = storage()
  const a = createLearningQueue('A', { storage: disk, fetch: async (_, args) => ({ ok: true, json: async () => ({ ...JSON.parse(args.body), accepted: true, user_id: 'B' }) }) })
  a.enqueue('course', payload); a.start(); await a.flush(); a.stop()
  assert.equal(a.pendingCount(), 1)
  let calls = 0
  const b = createLearningQueue('B', { storage: disk, fetch: async () => { calls++; throw Error() } })
  b.start(); await b.flush(); b.stop()
  assert.equal(calls, 0)
  await a.flush()
  assert.equal(a.pendingCount(), 1)
})
test('permanently rejected head is retained without blocking later course events', async () => {
  const calls = []
  const queue = createLearningQueue('A', { storage: storage(), fetch: async (url, args) => {
    calls.push(url)
    if (url.includes('missing')) return { ok: false, status: 404 }
    return { ok: true, json: async () => ({ ...JSON.parse(args.body), accepted: true }) }
  } })
  queue.enqueue('missing', payload)
  queue.enqueue('good', payload)
  queue.start(); await queue.flush(); queue.stop()
  assert.equal(calls.length, 2)
  assert.equal(queue.pendingCount(), 1)
})
test('museum events are delivered to the museum tracking endpoint', async () => {
  let requested
  const queue = createLearningQueue('A', { storage: storage(), fetch: async (url, args) => {
    requested = url
    const body = JSON.parse(args.body)
    return { ok: true, json: async () => ({ ...body, accepted: true }) }
  } })
  queue.enqueue('museum-1', payload, 'museum')
  queue.start(); await queue.flush(); queue.stop()
  assert.equal(requested, '/api/v1/museum-videos/museum-1/events')
})
test('independent tabs append without overwrites and acknowledgment deletes only its event', async () => {
  const disk = storage()
  const a = createLearningQueue('A', { storage: disk, fetch: async (_, args) => {
    const body = JSON.parse(args.body)
    if (body.media_from_ms === 5000) return { ok: false, status: 422 }
    return { ok: true, json: async () => ({ ...body, accepted: true }) }
  } })
  const b = createLearningQueue('A', { storage: disk })
  a.enqueue('first', payload)
  b.enqueue('second', { ...payload, media_from_ms: 5000, media_to_ms: 10000 })
  assert.equal(disk.length, 2)
  assert.equal(createLearningQueue('A', { storage: disk }).pendingCount(), 2)
  a.start(); await a.flush(); a.stop()
  assert.equal(disk.length, 1)
  const rebuilt = createLearningQueue('A', { storage: disk })
  assert.equal(rebuilt.pendingCount(), 1)
  assert.equal(JSON.parse(disk.getItem(disk.key(0))).course_id, 'second')
})
test('empty repeated flush and unchanged storage do not emit change notifications', async () => {
  const disk = storage()
  const queue = createLearningQueue('A', { storage: disk, fetch: async () => ({ ok: false, status: 422 }) })
  let notifications = 0
  queue.subscribe(() => { notifications++ })
  queue.start(); await queue.flush(); await queue.flush()
  assert.equal(notifications, 0)
  queue.enqueue('course', payload)
  await queue.flush(); await queue.flush()
  assert.equal(notifications, 1)
  queue.stop()
})
test('storage enumeration order cannot reverse chronological playback delivery', async () => {
  const disk = storage()
  const originalKey = disk.key
  disk.key = index => originalKey(disk.length - index - 1)
  const writer = createLearningQueue('A', { storage: disk })
  writer.enqueue('course', payload)
  writer.enqueue('course', { ...payload, media_from_ms: 5000, media_to_ms: 16040 })
  const positions = []
  const restored = createLearningQueue('A', { storage: disk, fetch: async (_, args) => {
    const body = JSON.parse(args.body)
    assert.equal('queued_at' in body, false)
    positions.push(body.media_to_ms)
    return { ok: true, json: async () => ({ ...body, accepted: true }) }
  } })
  restored.start(); await restored.flush(); restored.stop()
  assert.deepEqual(positions, [5000, 16040])
})
