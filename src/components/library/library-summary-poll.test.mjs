import assert from 'node:assert/strict'
import { test } from 'node:test'
import { librarySummaryPollDelay, startLibrarySummaryPoll } from './library-summary-poll.ts'

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }

test('backs off from 10 to 20 to 30 seconds within a ten-minute budget', () => {
  assert.equal(librarySummaryPollDelay(0), 10_000)
  assert.equal(librarySummaryPollDelay(60_000), 20_000)
  assert.equal(librarySummaryPollDelay(180_000), 30_000)
  assert.equal(librarySummaryPollDelay(595_000), 5_000)
  assert.equal(librarySummaryPollDelay(600_000), null)
})

test('stops after a terminal summary and never overlaps requests', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  let calls = 0
  let resolve
  const results = []
  const stop = startLibrarySummaryPoll({
    startedAt: 0,
    load: () => { calls += 1; return new Promise(done => { resolve = done }) },
    onResult: value => results.push(value), onError: assert.fail, onLimit: assert.fail,
  })
  context.mock.timers.tick(10_000)
  assert.equal(calls, 1)
  resolve({ status: 'ready' })
  await flush()
  context.mock.timers.tick(600_000)
  assert.equal(calls, 1)
  assert.deepEqual(results, [{ status: 'ready' }])
  stop()
})

test('cancels an in-flight request when the view closes and ignores a late response', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  let signal
  let resolve
  let delivered = false
  const stop = startLibrarySummaryPoll({
    startedAt: 0,
    load: value => { signal = value; return new Promise(done => { resolve = done }) },
    onResult: () => { delivered = true }, onError: assert.fail, onLimit: assert.fail,
  })
  stop()
  assert.equal(signal.aborted, true)
  resolve({ status: 'pending' })
  await flush()
  context.mock.timers.tick(600_000)
  assert.equal(delivered, false)
})

test('makes one final read at ten minutes then ends the watch', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  let calls = 0
  let limits = 0
  startLibrarySummaryPoll({ startedAt: -590_000, load: async () => { calls += 1; return { status: 'pending' } }, onResult: () => {}, onError: assert.fail, onLimit: () => { limits += 1 } })
  await flush()
  context.mock.timers.tick(10_000)
  await flush()
  context.mock.timers.tick(600_000)
  assert.equal(limits, 1)
  assert.equal(calls, 2)
})

test('aborts a stalled request and reports a timeout once without automatic retry', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  let calls = 0
  let signal
  const errors = []
  startLibrarySummaryPoll({ startedAt: 0, load: value => { calls += 1; signal = value; return new Promise(() => {}) }, onResult: assert.fail, onError: error => errors.push(error.message), onLimit: assert.fail })
  context.mock.timers.tick(15_000)
  assert.equal(signal.aborted, true)
  assert.deepEqual(errors, ['读取总结状态超时，请手动刷新'])
  context.mock.timers.tick(600_000)
  assert.equal(calls, 1)
})
