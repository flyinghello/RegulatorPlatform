import type { LearningSegment } from './learning-queue'

/** Samples actual playback; seeks never turn skipped media into watched time. */
export function attachPlaybackTracker(
  video: HTMLVideoElement,
  onSegment: (segment: LearningSegment) => void,
  options: { now?: () => number; intervalMs?: number } = {},
) {
  const now = options.now ?? (() => performance.now())
  let playing = !video.paused && !video.ended && !video.seeking && video.readyState >= 3
  let lastTime = now()
  let lastMedia = video.currentTime * 1000
  let rate = video.playbackRate
  let start = lastMedia
  let elapsed = 0
  let end = lastMedia
  const reset = () => { lastTime = now(); lastMedia = video.currentTime * 1000; rate = video.playbackRate; start = lastMedia; end = lastMedia }
  const emit = () => {
    if (elapsed >= 1 && end > start) {
      const count = Math.ceil(elapsed / 30000)
      for (let i = 0; i < count; i++) {
        const from = Math.min(i * 30000, elapsed)
        const to = Math.min((i + 1) * 30000, elapsed)
        onSegment({
          media_from_ms: Math.round(start + (end - start) * from / elapsed),
          media_to_ms: Math.round(start + (end - start) * to / elapsed),
          elapsed_ms: Math.round(to - from),
        })
      }
    }
    elapsed = 0
    start = end
  }
  const sample = () => {
    const time = now()
    const media = video.currentTime * 1000
    const wall = Math.max(0, time - lastTime)
    const delta = media - lastMedia
    if (playing && !video.seeking && rate > 0 && delta > 0 && delta <= wall * rate + 250) {
      elapsed += Math.min(wall, delta / rate)
      end = media
    } else if (delta < 0 || delta > wall * rate + 250) {
      emit()
      start = media
      end = media
    }
    lastTime = time
    lastMedia = media
    if (elapsed >= (options.intervalMs ?? 5000)) emit()
  }
  const resume = () => {
    if (playing || video.paused || video.ended || video.seeking) return
    reset()
    playing = true
  }
  const pause = () => { sample(); emit(); playing = false }
  // seeking fires after currentTime changed; use the last trusted sample.
  const seek = () => { emit(); playing = false }
  const seeked = () => { reset(); playing = !video.paused && !video.ended && video.readyState >= 3 }
  const ratechange = () => { sample(); emit(); reset() }
  const handlers: Record<string, () => void> = {
    play: resume, playing: resume, pause, ended: pause, waiting: pause,
    timeupdate: sample, seeking: seek, seeked, ratechange,
  }
  Object.entries(handlers).forEach(([name, handler]) => video.addEventListener(name, handler))
  const pagehide = () => { sample(); emit() }
  globalThis.addEventListener?.('pagehide', pagehide)
  const timer = setInterval(sample, 1000)
  return () => {
    clearInterval(timer)
    Object.entries(handlers).forEach(([name, handler]) => video.removeEventListener(name, handler))
    globalThis.removeEventListener?.('pagehide', pagehide)
    sample()
    emit()
  }
}
