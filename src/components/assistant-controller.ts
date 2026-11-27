/** Coordinates mascot animation only; course playback and questions belong to callers. */
export type AssistantPoint = { x: number; y: number }
export type ActionResult = { status: 'completed' } | { status: 'cancelled'; reason: string } | { status: 'unavailable' }
export type ActionOptions = { signal?: AbortSignal }
export type AssistantCommand = { type: 'fly'; point: AssistantPoint } | { type: 'wink' }
export interface AssistantDriver {
  start(command: AssistantCommand, finish: (result: ActionResult) => void): void
  cancel(): void
  setAutonomous(enabled: boolean): void
  getHomePoint(): AssistantPoint | null
}

export function createAssistantController() {
  let driver: AssistantDriver | undefined
  // The mascot is deliberately quiet unless a learner explicitly invokes it.
  // Learning flows may opt into a named action, but must never enable random flight.
  let autonomous = false
  let pending: ((result: ActionResult) => void) | undefined
  const cancel = (reason = 'cancelled') => {
    const finish = pending
    finish?.({ status: 'cancelled', reason })
    driver?.cancel()
  }
  const run = (command: AssistantCommand, options: ActionOptions = {}): Promise<ActionResult> => {
    cancel('superseded')
    if (options.signal?.aborted) return Promise.resolve({ status: 'cancelled', reason: 'aborted' })
    if (command.type === 'fly' && (!Number.isFinite(command.point.x) || !Number.isFinite(command.point.y))) {
      return Promise.resolve({ status: 'cancelled', reason: 'invalid-target' })
    }
    if (!driver) return Promise.resolve({ status: 'unavailable' })
    const activeDriver = driver
    return new Promise(resolve => {
      let settled = false
      const onAbort = () => cancel('aborted')
      const finish = (result: ActionResult) => {
        if (settled) return
        settled = true
        options.signal?.removeEventListener('abort', onAbort)
        if (pending === finish) pending = undefined
        resolve(result)
      }
      pending = finish
      options.signal?.addEventListener('abort', onAbort, { once: true })
      try { activeDriver.start(command, finish) } catch {
        finish({ status: 'unavailable' })
        activeDriver.cancel()
      }
    })
  }
  return {
    flyTo: (point: AssistantPoint, options?: ActionOptions) => run({ type: 'fly', point: { ...point } }, options),
    returnHome: (options?: ActionOptions) => {
      const point = driver?.getHomePoint()
      return point ? run({ type: 'fly', point }, options) : Promise.resolve({ status: 'unavailable' as const })
    },
    playAction: (_action: 'wink', options?: ActionOptions) => run({ type: 'wink' }, options),
    cancel,
    getAutonomous: () => autonomous,
    setAutonomous(enabled: boolean) { autonomous = enabled; driver?.setAutonomous(enabled) },
    /** Component lifecycle integration; application callers should use the action methods. */
    registerDriver(next: AssistantDriver) {
      cancel('driver-replaced')
      driver = next
      next.setAutonomous(autonomous)
      return () => {
        if (driver !== next) return
        cancel('unmounted')
        driver = undefined
      }
    },
  }
}

export const assistantController = createAssistantController()
