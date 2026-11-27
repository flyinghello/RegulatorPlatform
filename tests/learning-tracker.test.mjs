import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

function load(path, extras = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const context = { exports: {}, setInterval: () => 1, clearInterval() {}, ...extras }
  vm.runInNewContext(compiled, context)
  return context.exports
}
function tracker() {
  let clock = 0
  const handlers = {}
  const pageHandlers = {}
  const video = { paused: false, ended: false, seeking: false, readyState: 4, currentTime: 0, playbackRate: 1,
    addEventListener: (name, handler) => { handlers[name] = handler }, removeEventListener() {} }
  const segments = []
  const { attachPlaybackTracker } = load('../src/features/learning/playback-tracker.ts', {
    addEventListener: (name, handler) => { pageHandlers[name] = handler },
    removeEventListener: name => { delete pageHandlers[name] },
  })
  const stop = attachPlaybackTracker(video, segment => segments.push(segment), { now: () => clock })
  const advance = (wall, media, event = 'timeupdate') => { clock += wall; video.currentTime += media; handlers[event]() }
  return { video, segments, stop, advance, handlers, pageHandlers }
}
test('double-speed reports wall time and cleanup records remaining playback', () => {
  const t = tracker()
  t.video.playbackRate = 2; t.handlers.ratechange()
  t.advance(5000, 10)
  t.advance(1000, 2)
  t.stop()
  assert.equal(t.segments.length, 2)
  assert.equal(t.segments[0].elapsed_ms, 5000)
  assert.equal(t.segments[0].media_to_ms, 10000)
  assert.equal(t.segments[1].elapsed_ms, 1000)
})
test('seek preserves trusted samples and resumes without counting skipped video', () => {
  const t = tracker()
  t.advance(2000, 2)
  t.video.seeking = true; t.video.currentTime = 90; t.handlers.seeking()
  t.video.seeking = false; t.handlers.seeked()
  t.advance(1000, 1); t.stop()
  assert.equal(t.segments[0].media_to_ms, 2000)
  assert.equal(t.segments[1].media_from_ms, 90000)
  assert.equal(t.segments.reduce((sum, item) => sum + item.elapsed_ms, 0), 3000)
})
test('buffering and rate changes cannot inflate elapsed time', () => {
  const t = tracker()
  t.advance(1000, 1)
  t.video.playbackRate = 0.5; t.handlers.ratechange()
  t.advance(2000, 1)
  t.handlers.waiting()
  t.advance(10000, 0)
  t.handlers.playing()
  t.advance(2000, 1); t.stop()
  assert.equal(t.segments.reduce((sum, item) => sum + item.elapsed_ms, 0), 5000)
})
test('pagehide synchronously emits remainder and cleanup removes its listener', () => {
  const t = tracker()
  t.advance(1200, 1.2)
  t.pageHandlers.pagehide()
  assert.equal(t.segments[0].elapsed_ms, 1200)
  t.stop()
  assert.equal(t.segments.length, 1)
  assert.equal(t.pageHandlers.pagehide, undefined)
})
test('throttled long samples split into contiguous bounded segments', () => {
  const t = tracker()
  t.advance(125000, 125)
  t.stop()
  assert.equal(t.segments.length, 5)
  assert.equal(t.segments.reduce((sum, segment) => sum + segment.elapsed_ms, 0), 125000)
  t.segments.forEach((segment, i) => {
    assert.ok(segment.elapsed_ms <= 30000)
    if (i) assert.equal(segment.media_from_ms, t.segments[i - 1].media_to_ms)
  })
  assert.equal(t.segments.at(-1).media_to_ms, 125000)
})
