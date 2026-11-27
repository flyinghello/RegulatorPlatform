const WATCH_MS = 600_000
const REQUEST_MS = 15_000

export function librarySummaryPollDelay(elapsedMs: number): number | null {
  if (elapsedMs >= WATCH_MS) return null
  const interval = elapsedMs < 60_000 ? 10_000 : elapsedMs < 180_000 ? 20_000 : 30_000
  return Math.min(interval, WATCH_MS - elapsedMs)
}

export function startLibrarySummaryPoll<T extends { status: string }>({ startedAt, load, onResult, onError, onLimit }: {
  startedAt: number
  load: (signal: AbortSignal) => Promise<T>
  onResult: (value: T) => void
  onError: (error: Error) => void
  onLimit: () => void
}): () => void {
  let stopped = false
  let active: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let requestTimer: ReturnType<typeof setTimeout> | undefined

  function stop() {
    stopped = true
    clearTimeout(timer)
    clearTimeout(requestTimer)
    active?.abort()
  }

  function fail(error: Error) {
    stop()
    onError(error)
  }

  async function read() {
    if (stopped) return
    const controller = new AbortController()
    active = controller
    requestTimer = setTimeout(() => fail(new Error('读取总结状态超时，请手动刷新')), REQUEST_MS)
    try {
      const value = await load(controller.signal)
      if (stopped || controller.signal.aborted) return
      clearTimeout(requestTimer)
      onResult(value)
      if (value.status !== 'pending') { stop(); return }
      const delay = librarySummaryPollDelay(Date.now() - startedAt)
      if (delay === null) { stop(); onLimit(); return }
      timer = setTimeout(() => { void read() }, delay)
    } catch (error) {
      if (!stopped && !controller.signal.aborted) fail(error instanceof Error ? error : new Error('无法读取 AI 总结'))
    } finally {
      clearTimeout(requestTimer)
      if (active === controller) active = null
    }
  }

  // A final read may start at the ten-minute boundary; its own timeout is 15 seconds.
  if (Date.now() - startedAt >= WATCH_MS) { stopped = true; onLimit() }
  else void read()
  return stop
}
