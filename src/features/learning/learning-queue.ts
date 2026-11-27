import { createClientId } from '../../lib/client-id'

export type LearningSegment = { media_from_ms: number; media_to_ms: number; elapsed_ms: number }
export type LearningPayload = LearningSegment & { course_version: number; duration_ms: number }
type LearningTarget = 'course' | 'museum'
type StoredEvent = LearningPayload & { user_id: string; event_id: string; course_id: string; target: LearningTarget; queued_at: number }
type QueueOptions = { storage?: Storage; fetch?: typeof fetch; timeoutMs?: number; retryMs?: number }

/** Durable, account-scoped outbox. Only a started queue may send requests. */
export function createLearningQueue(userId: string, options: QueueOptions = {}) {
  const prefix = `regulatory.learning-outbox.v2.${encodeURIComponent(userId)}.`
  let storage = options.storage
  try { storage ??= globalThis.localStorage } catch { /* private-mode storage may be unavailable */ }
  let events: StoredEvent[] = []
  let lastQueuedAt = 0
  const memoryOnly = new Map<string, StoredEvent>()
  let active = false
  let running: Promise<void> | undefined
  let retry: ReturnType<typeof setInterval> | undefined
  let controller: AbortController | undefined
  const listeners = new Set<() => void>()
  let notifiedIds = ''
  const eventIds = () => events.map(event => event.event_id).sort().join('\n')
  const notify = () => {
    const ids = eventIds()
    if (ids === notifiedIds) return
    notifiedIds = ids
    listeners.forEach(listener => listener())
  }
  const refresh = () => {
    if (!storage) return
    try {
      const saved = new Map(memoryOnly)
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        if (!key?.startsWith(prefix)) continue
        try {
          const event = JSON.parse(storage.getItem(key) ?? 'null')
          if (event?.user_id === userId && typeof event.event_id === 'string' &&
              key === prefix + event.event_id && typeof event.course_id === 'string' &&
              ['course_version', 'duration_ms', 'media_from_ms', 'media_to_ms', 'elapsed_ms'].every(field => Number.isFinite(event[field]))) {
            saved.set(event.event_id, { ...event, target: event.target === 'museum' ? 'museum' : 'course', queued_at: Number.isFinite(event.queued_at) ? event.queued_at : 0 })
          }
        } catch { /* skip malformed entries without discarding valid events */ }
      }
      events = [...saved.values()].sort((a, b) => a.queued_at - b.queued_at || a.event_id.localeCompare(b.event_id))
      lastQueuedAt = Math.max(lastQueuedAt, ...events.map(event => event.queued_at))
    } catch { /* retain current memory state if storage access is unavailable */ }
  }
  refresh()
  notifiedIds = eventIds()
  const flush = (): Promise<void> => {
    if (!active) return Promise.resolve()
    if (running) return running
    refresh()
    notify()
    running = (async () => {
      // One attempt per saved event per pass: a rejected old course must not
      // prevent unrelated courses from syncing, nor create a tight retry loop.
      const attemptedIds = new Set<string>()
      while (active) {
        const event = events.find(item => !attemptedIds.has(item.event_id))
        if (!event) break
        attemptedIds.add(event.event_id)
        controller = new AbortController()
        const timeout = setTimeout(() => controller?.abort(), options.timeoutMs ?? 10000)
        try {
          const body = {
            user_id: event.user_id, event_id: event.event_id,
            course_version: event.course_version, duration_ms: event.duration_ms,
            media_from_ms: event.media_from_ms, media_to_ms: event.media_to_ms, elapsed_ms: event.elapsed_ms,
          }
          const endpoint = event.target === 'museum' ? `/api/v1/museum-videos/${encodeURIComponent(event.course_id)}/events` : `/api/v1/courses/${encodeURIComponent(event.course_id)}/events`
          const response = await (options.fetch ?? globalThis.fetch)(endpoint, {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: controller.signal,
          })
          if (response.status === 401 || response.status === 403) break
          if (!response.ok) continue
          const result = await response.json()
          if (result.event_id !== event.event_id || result.user_id !== userId ||
              !(result.accepted === true || result.duplicate === true)) continue
          events = events.filter(item => item.event_id !== event.event_id)
          memoryOnly.delete(event.event_id)
          try { storage?.removeItem(prefix + event.event_id) } catch { /* duplicate delivery remains safe */ }
          notify()
        } catch { /* preserve this event and attempt other queued events */ } finally { clearTimeout(timeout); controller = undefined }
      }
    })().finally(() => { running = undefined })
    return running
  }
  const online = () => { void flush() }
  const storageChanged = (event: StorageEvent) => {
    if (event.storageArea && event.storageArea !== storage) return
    if (event.key !== null && !event.key.startsWith(prefix)) return
    refresh()
    notify()
    void flush()
  }
  return {
    enqueue(courseId: string, payload: LearningPayload, target: LearningTarget = 'course') {
      if (!(payload.elapsed_ms > 0) || !(payload.media_to_ms > payload.media_from_ms)) return
      lastQueuedAt = Math.max(Date.now(), lastQueuedAt + 1)
      const event = { ...payload, course_id: courseId, target, user_id: userId, event_id: createClientId(), queued_at: lastQueuedAt }
      events.push(event)
      memoryOnly.set(event.event_id, event)
      try {
        if (storage) {
          storage.setItem(prefix + event.event_id, JSON.stringify(event))
          memoryOnly.delete(event.event_id)
        }
      } catch { /* retain in-memory events if disk is full */ }
      notify()
      void flush()
    },
    flush,
    pendingCount: () => events.length,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    start() {
      if (active) return
      active = true
      globalThis.addEventListener?.('online', online)
      globalThis.addEventListener?.('storage', storageChanged)
      retry = setInterval(online, options.retryMs ?? 15000)
      void flush()
    },
    stop() {
      active = false
      controller?.abort()
      if (retry) clearInterval(retry)
      globalThis.removeEventListener?.('online', online)
      globalThis.removeEventListener?.('storage', storageChanged)
    },
  }
}

export type LearningQueue = ReturnType<typeof createLearningQueue>
