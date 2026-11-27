import { useCallback, useEffect, useRef, useState } from 'react'
import { assistantController, type ActionResult } from './assistant-controller'
import MascotChat from './MascotChat'

type Point = { x: number; y: number }
type SavedPoint = { version: 1; xRatio: number; yRatio: number }

const STORAGE_KEY = 'regulatory-platform:assistant-position:v1'
const EDGE_GAP = 10

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function readSavedPoint(): SavedPoint | null {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<SavedPoint> | null
    if (value?.version !== 1 || !Number.isFinite(value.xRatio) || !Number.isFinite(value.yRatio)) return null
    return {
      version: 1,
      xRatio: clamp(value.xRatio as number, 0, 1),
      yRatio: clamp(value.yRatio as number, 0, 1),
    }
  } catch {
    return null
  }
}

type Phase = 'idle' | 'greet' | 'walk'
const idleImage = '/assets/doctor-idle.png'
const greetingAnimation = '/assets/doctor-greeting-wave.gif'
const walkingAnimation = '/assets/doctor-turn-walk-turn.gif'

export default function DraggableAssistant({ page }: { page: 'home' | 'live' | 'player' | 'explain' | 'qa' | 'quest' | 'analytics' | 'growth' }) {
  const [image, setImage] = useState(idleImage)
  const [facingLeft, setFacingLeft] = useState(false)
  const readyRef = useRef(false)
  const autonomousRef = useRef(assistantController.getAutonomous())
  const commandRef = useRef<((result: ActionResult) => void) | null>(null)
  const pausedRef = useRef({ hover: false, focus: false })
  const animationRef = useRef({ phase: 'idle' as Phase, elapsed: 0, duration: 8000, from: { x: 0, y: 0 }, to: { x: 0, y: 0 } })
  const resetAnimation = useCallback(() => {
    animationRef.current.phase = 'idle'
    animationRef.current.elapsed = 0
    animationRef.current.duration = 6000 + Math.random() * 6000
    setImage(idleImage)
    setFacingLeft(false)
  }, [])
  const finishCommand = useCallback((result: ActionResult) => {
    const finish = commandRef.current
    commandRef.current = null
    resetAnimation()
    finish?.(result)
  }, [resetAnimation])
  const rootRef = useRef<HTMLButtonElement>(null)
  const dragRef = useRef({ pointerId: -1, dx: 0, dy: 0, startX: 0, startY: 0, startedAt: 0, moved: false })
  const longPressTimer = useRef<number | null>(null)
  const positionRef = useRef<Point>({ x: -1, y: -1 })
  const homeRef = useRef<Point>({ x: -1, y: -1 })
  const [position, setPosition] = useState<Point>({ x: -1, y: -1 })
  const [dragging, setDragging] = useState(false)
  const [pressing, setPressing] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [nudgeId, setNudgeId] = useState(0)

  const nudge = useCallback(() => {
    setNudgeId(current => current + 1)
    void assistantController.playAction('wink')
  }, [])

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
    longPressTimer.current = null
    setPressing(false)
  }, [])

  const openMascotChat = useCallback(() => setChatOpen(true), [])
  const closeMascotChat = useCallback(() => setChatOpen(false), [])
  const restoreMascotFocus = useCallback(() => rootRef.current?.focus(), [])

  useEffect(() => {
    const clearWhenHidden = () => { if (document.hidden) clearLongPress() }
    document.addEventListener('visibilitychange', clearWhenHidden)
    return () => { document.removeEventListener('visibilitychange', clearWhenHidden); clearLongPress() }
  }, [clearLongPress])

  const bounds = useCallback(() => {
    const rect = rootRef.current?.getBoundingClientRect()
    const width = window.visualViewport?.width ?? window.innerWidth
    const height = window.visualViewport?.height ?? window.innerHeight
    return {
      maxX: Math.max(EDGE_GAP, width - (rect?.width ?? 132) - EDGE_GAP),
      maxY: Math.max(EDGE_GAP, height - (rect?.height ?? 156) - EDGE_GAP),
    }
  }, [])

  const savePosition = useCallback((point: Point) => {
    const { maxX, maxY } = bounds()
    const value: SavedPoint = {
      version: 1,
      xRatio: clamp((point.x - EDGE_GAP) / Math.max(1, maxX - EDGE_GAP), 0, 1),
      yRatio: clamp((point.y - EDGE_GAP) / Math.max(1, maxY - EDGE_GAP), 0, 1),
    }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)) } catch { /* storage may be disabled */ }
  }, [bounds])

  const restorePosition = useCallback(() => {
    const { maxX, maxY } = bounds()
    const saved = readSavedPoint()
    const next = saved ? {
      x: EDGE_GAP + saved.xRatio * (maxX - EDGE_GAP),
      y: EDGE_GAP + saved.yRatio * (maxY - EDGE_GAP),
    } : { x: maxX, y: maxY }
    positionRef.current = next
    homeRef.current = next
    setPosition(next)
  }, [bounds])

  useEffect(() => {
    let frameId = 0
    const scheduleRestore = () => {
      finishCommand({ status: 'cancelled', reason: 'viewport-changed' })
      window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(() => {
        if (positionRef.current.x < 0) { restorePosition(); return }
        const { maxX, maxY } = bounds()
        const next = { x: clamp(positionRef.current.x, EDGE_GAP, maxX), y: clamp(positionRef.current.y, EDGE_GAP, maxY) }
        positionRef.current = next
        setPosition(next)
      })
    }
    scheduleRestore()
    window.addEventListener('resize', scheduleRestore)
    window.addEventListener('fullscreenchange', scheduleRestore)
    window.visualViewport?.addEventListener('resize', scheduleRestore)
    return () => {
      window.cancelAnimationFrame(frameId)
      window.removeEventListener('resize', scheduleRestore)
      window.removeEventListener('fullscreenchange', scheduleRestore)
      window.visualViewport?.removeEventListener('resize', scheduleRestore)
    }
  }, [restorePosition, finishCommand, bounds, savePosition])

  useEffect(() => {
    let cancelled = false
    const sources = [idleImage, greetingAnimation, walkingAnimation]
    Promise.all(sources.map(src => new Promise<void>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Sprite unavailable'))
      img.src = src
    }))).then(() => {
      if (cancelled) return
      readyRef.current = true
      resetAnimation()
    }).catch(() => {
      if (cancelled) return
      readyRef.current = false
      finishCommand({ status: 'unavailable' })
      setImage(idleImage)
    })
    return () => { cancelled = true; readyRef.current = false }
  }, [resetAnimation, finishCommand])

  useEffect(() => assistantController.registerDriver({
    start(command, finish) {
      if (!readyRef.current || positionRef.current.x < 0 || dragRef.current.pointerId !== -1) {
        finish({ status: 'unavailable' })
        return
      }
      resetAnimation()
      commandRef.current = finish
      const state = animationRef.current
      if (command.type === 'fly') {
        const { maxX, maxY } = bounds()
        state.from = { ...positionRef.current }
        state.to = { x: clamp(command.point.x, EDGE_GAP, maxX), y: clamp(command.point.y, EDGE_GAP, maxY) }
        state.phase = 'walk'
        state.elapsed = 0
        state.duration = 1600
        setImage(walkingAnimation)
        setFacingLeft(state.to.x < state.from.x)
      } else {
        state.phase = 'greet'
        state.elapsed = 0
        state.duration = 1600
        setImage(greetingAnimation)
      }
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        if (command.type === 'fly') {
          positionRef.current = { ...state.to }
          setPosition({ ...state.to })
          // A scripted flight is temporary. Only an explicit drag or keyboard move
          // may change the learner's saved dock position.
        }
        finishCommand({ status: 'completed' })
      }
    },
    cancel() { commandRef.current = null; resetAnimation() },
    setAutonomous(enabled) {
      autonomousRef.current = enabled
      if (!commandRef.current) resetAnimation()
    },
    getHomePoint() {
      return homeRef.current.x < 0 ? null : { ...homeRef.current }
    },
  }), [bounds, finishCommand, resetAnimation, savePosition])

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frameId = 0
    let previous = 0
    const onPreference = () => {
      if (commandRef.current && reduced.matches) {
        const state = animationRef.current
        if (state.phase === 'walk') {
          positionRef.current = { ...state.to }
          setPosition({ ...state.to })
        }
        finishCommand({ status: 'completed' })
      } else if (!commandRef.current) resetAnimation()
    }
    reduced.addEventListener('change', onPreference)
    const tick = (now: number) => {
      const delta = previous ? Math.min(now - previous, 100) : 0
      previous = now
      const paused = document.hidden || reduced.matches || !readyRef.current || (!commandRef.current && (!autonomousRef.current || pausedRef.current.hover || pausedRef.current.focus)) || dragRef.current.pointerId !== -1 || positionRef.current.x < 0
      if (!paused) {
        const state = animationRef.current
        state.elapsed += delta
        if (state.phase === 'idle' && state.elapsed >= state.duration) {
          if (Math.random() < .4) {
            state.phase = 'greet'
            state.elapsed = 0
            state.duration = 1600
            setImage(greetingAnimation)
            setFacingLeft(false)
          } else {
            const { maxX, maxY } = bounds()
            state.from = { ...positionRef.current }
            const availableWidth = maxX - EDGE_GAP
            let targetX = EDGE_GAP + Math.random() * availableWidth
            if (Math.abs(targetX - state.from.x) < availableWidth * .25) {
              targetX = state.from.x < EDGE_GAP + availableWidth / 2
                ? maxX - Math.random() * availableWidth * .25
                : EDGE_GAP + Math.random() * availableWidth * .25
            }
            state.to = { x: targetX, y: Math.max(EDGE_GAP, maxY - 85) }
            setFacingLeft(state.to.x < state.from.x)
            state.phase = 'walk'
            state.elapsed = 0
            state.duration = 1600
            setImage(walkingAnimation)
          }
        }
        if (state.phase === 'greet') {
          if (state.elapsed >= state.duration) finishCommand({ status: 'completed' })
        } else if (state.phase === 'walk') {
          const progress = Math.min(1, state.elapsed / state.duration)
          const ease = progress * progress * (3 - 2 * progress)
          const { maxX, maxY } = bounds()
          const point = {
            x: clamp(state.from.x + (state.to.x - state.from.x) * ease, EDGE_GAP, maxX),
            y: clamp(state.from.y + (state.to.y - state.from.y) * ease, EDGE_GAP, maxY),
          }
          positionRef.current = point
          setPosition(point)
          if (progress === 1) finishCommand({ status: 'completed' })
        }
      }
      frameId = window.requestAnimationFrame(tick)
    }
    frameId = window.requestAnimationFrame(tick)
    return () => { window.cancelAnimationFrame(frameId); reduced.removeEventListener('change', onPreference) }
  }, [bounds, finishCommand, resetAnimation, savePosition])

  const finishDrag = (pointerId: number) => {
    if (dragRef.current.pointerId !== pointerId) return
    dragRef.current.pointerId = -1
    if (rootRef.current?.hasPointerCapture(pointerId)) rootRef.current.releasePointerCapture(pointerId)
    setDragging(false)
    resetAnimation()
    homeRef.current = { ...positionRef.current }
    savePosition(positionRef.current)
  }

  return (
    <>
    <button
      ref={rootRef}
      className={`draggable-assistant ${dragging ? 'is-dragging' : ''} ${pressing ? 'is-pressing' : ''}`}
      style={{ visibility: position.x < 0 ? 'hidden' : 'visible', transform: `translate3d(${Math.max(0, position.x)}px, ${Math.max(0, position.y)}px, 0)` }}
      aria-label="可拖动学习助手；点击提问"
      aria-describedby="assistant-controls"
      title="点击向学习助手提问"
      onPointerEnter={() => {
        // Hover is an intentional, low-friction greeting.  It must remain
        // available even when autonomous roaming is disabled, otherwise the
        // mascot appears unresponsive until a hidden gesture is discovered.
        pausedRef.current.hover = true
        if (!commandRef.current) nudge()
      }}
      onPointerLeave={() => { pausedRef.current.hover = false }}
      onFocus={(event) => { pausedRef.current.focus = dragRef.current.pointerId === -1 && event.currentTarget.matches(':focus-visible') }}
      onBlur={() => { pausedRef.current.focus = false }}
      onPointerDown={(event) => {
        if (position.x < 0 || event.button !== 0 || !event.isPrimary) return
        finishCommand({ status: 'cancelled', reason: 'dragged' })
        pausedRef.current.focus = false
        const rect = event.currentTarget.getBoundingClientRect()
        dragRef.current = { pointerId: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top, startX: event.clientX, startY: event.clientY, startedAt: performance.now(), moved: false }
        event.currentTarget.setPointerCapture(event.pointerId)
        setPressing(true)
        longPressTimer.current = window.setTimeout(() => {
          const drag = dragRef.current
          if (drag.pointerId !== event.pointerId || drag.moved) return
          clearLongPress()
          if (rootRef.current?.hasPointerCapture(event.pointerId)) rootRef.current.releasePointerCapture(event.pointerId)
          dragRef.current.pointerId = -1
          openMascotChat()
        }, 600)
        nudge()
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (drag.pointerId !== event.pointerId) return
        const { maxX, maxY } = bounds()
        const next = {
          x: clamp(event.clientX - drag.dx, EDGE_GAP, maxX),
          y: clamp(event.clientY - drag.dy, EDGE_GAP, maxY),
        }
        if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 8) {
          drag.moved = true
          clearLongPress()
        }
        if (drag.moved) {
          setDragging(true)
        }
        positionRef.current = next
        setPosition(next)
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current
        if (drag.pointerId !== event.pointerId) return
        clearLongPress()
        finishDrag(event.pointerId)
      }}
      onPointerCancel={(event) => { clearLongPress(); finishDrag(event.pointerId) }}
      onLostPointerCapture={(event) => {
        if (dragRef.current.pointerId !== event.pointerId) return
        clearLongPress()
        dragRef.current.pointerId = -1
        setDragging(false)
        homeRef.current = { ...positionRef.current }
        savePosition(positionRef.current)
      }}
      onClick={(event) => { event.preventDefault(); if (!dragRef.current.moved) openMascotChat() }}
      onKeyDown={(event) => {
        pausedRef.current.focus = true
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openMascotChat(); return }
        const step = event.shiftKey ? 28 : 10
        const delta = event.key === 'ArrowLeft' ? [-step, 0] : event.key === 'ArrowRight' ? [step, 0] : event.key === 'ArrowUp' ? [0, -step] : event.key === 'ArrowDown' ? [0, step] : null
        if (!delta) return
        event.preventDefault()
        finishCommand({ status: 'cancelled', reason: 'keyboard-moved' })
        const { maxX, maxY } = bounds()
        const point = positionRef.current
        const next = { x: clamp(point.x + delta[0], EDGE_GAP, maxX), y: clamp(point.y + delta[1], EDGE_GAP, maxY) }
        positionRef.current = next
        setPosition(next)
        homeRef.current = { ...next }
        savePosition(next)
      }}
    >
      <span className="assistant-hint">点击提问 · 拖动移动</span>
      <span id="assistant-controls" className="assistant-controls">点击或按 Enter 提问；拖动或按方向键移动；按 Shift 加方向键可快速移动。</span>
      <span className="assistant-glow" aria-hidden="true" />
      <img key={nudgeId} className={`assistant-nudge ${facingLeft ? 'is-facing-left' : ''}`} src={image} onError={() => { readyRef.current = false; finishCommand({ status: 'unavailable' }); setImage(idleImage) }} alt="法规学习医生" draggable={false} />
    </button>
    {chatOpen && <MascotChat page={page} onClose={closeMascotChat} returnFocus={restoreMascotFocus} />}
    </>
  )
}
