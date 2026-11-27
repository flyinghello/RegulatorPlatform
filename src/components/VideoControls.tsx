import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { SelectField } from './ui/SelectField'

type VideoControlsProps = {
  videoRef: RefObject<HTMLVideoElement | null>
  onTogglePlayback?: () => void
  onSeek?: (seconds: number) => void
  onFullscreen?: () => void
}

function formatTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export default function VideoControls({ videoRef, onTogglePlayback, onSeek, onFullscreen }: VideoControlsProps) {
  const [media, setMedia] = useState({ paused: true, muted: false, volume: 1, rate: 1, time: 0, duration: 0 })
  const [error, setError] = useState('')
  const previousVolume = useRef(1)
  const [volumeOpen, setVolumeOpen] = useState(false)
  const volumeRef = useRef<HTMLDivElement>(null)
  const bindingRef = useRef<{ video: HTMLVideoElement; dispose: () => void } | null>(null)
  useEffect(() => {
    if (!volumeOpen) return
    const dismiss = (event: PointerEvent) => {
      if (!volumeRef.current?.contains(event.target as Node)) setVolumeOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [volumeOpen])

  // Reconnect only when the committed video element changes. Sampling the
  // moving currentTime after each state update would create a render loop.
  useLayoutEffect(() => {
    const video = videoRef.current
    if (bindingRef.current?.video === video) return
    bindingRef.current?.dispose()
    bindingRef.current = null
    if (!video) return
    const sync = () => {
      const next = {
        paused: video.paused || video.ended,
        muted: video.muted,
        volume: video.volume,
        rate: video.playbackRate,
        time: Number.isFinite(video.currentTime) ? video.currentTime : 0,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      }
      setMedia(current => Object.keys(next).every(key => current[key as keyof typeof current] === next[key as keyof typeof next]) ? current : next)
    }
    const events = ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange', 'volumechange', 'ratechange', 'emptied']
    events.forEach(event => video.addEventListener(event, sync))
    bindingRef.current = { video, dispose: () => {
      events.forEach(event => video.removeEventListener(event, sync))
      video.pause()
    } }
    sync()
  })
  useLayoutEffect(() => () => {
    bindingRef.current?.dispose()
    bindingRef.current = null
  }, [])

  const togglePlayback = () => {
    setError('')
    if (onTogglePlayback) {
      onTogglePlayback()
      return
    }
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => setError('播放失败，请重试'))
    else video.pause()
  }

  const toggleMute = () => {
    const video = videoRef.current
    if (!video) return
    if (video.muted || video.volume === 0) {
      if (video.volume === 0) video.volume = previousVolume.current
      video.muted = false
    } else {
      previousVolume.current = video.volume
      video.muted = true
    }
  }

  const fullscreen = () => {
    setError('')
    if (onFullscreen) {
      onFullscreen()
      return
    }
    const target = videoRef.current?.parentElement
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => setError('退出全屏失败，请重试'))
    else if (target?.requestFullscreen) void target.requestFullscreen().catch(() => setError('无法进入全屏，请重试'))
  }

  const silent = media.muted || media.volume === 0
  return (
    <div className="player-controls" role="group" aria-label="视频播放控制">
      <button type="button" className="player-icon-button" onClick={togglePlayback} aria-label={media.paused ? '播放' : '暂停'} title={media.paused ? '播放' : '暂停'}>
        {media.paused ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
      </button>
      <input className="player-progress" type="range" min={0} max={media.duration || 1} step={0.1} value={Math.min(media.time, media.duration)} disabled={media.duration <= 0} aria-label="播放进度" aria-valuetext={`${formatTime(media.time)} / ${formatTime(media.duration)}`} onChange={event => {
        const seconds = Number(event.target.value)
        if (onSeek) onSeek(seconds)
        else if (videoRef.current) videoRef.current.currentTime = seconds
      }} />
      <span className="player-time">{formatTime(media.time)} / {formatTime(media.duration)}</span>
      <div className="player-volume-control" ref={volumeRef} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setVolumeOpen(false)
      }} onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          setVolumeOpen(false)
          volumeRef.current?.querySelector('button')?.focus()
        }
      }}>
      <button type="button" className="player-icon-button" onClick={() => setVolumeOpen(open => !open)} aria-label="调节音量" aria-expanded={volumeOpen} title="调节音量">
        {silent ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
      </button>
      {volumeOpen && <div className="player-volume-popup" role="group" aria-label="音量设置">
      <span className="player-volume-value">{Math.round((media.muted ? 0 : media.volume) * 100)}%</span>
      <input className="player-volume" type="range" min={0} max={1} step={0.05} value={media.muted ? 0 : media.volume} aria-label="音量" aria-orientation="vertical" aria-valuetext={`${Math.round((media.muted ? 0 : media.volume) * 100)}%`} title="音量" onChange={event => {
        const video = videoRef.current
        if (!video) return
        const volume = Number(event.target.value)
        video.volume = volume
        video.muted = volume === 0
        if (volume > 0) previousVolume.current = volume
      }} />
      <button type="button" onClick={toggleMute} aria-label={silent ? '取消静音' : '静音'} title={silent ? '取消静音' : '静音'}>{silent ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}</button>
      </div>}
      </div>
      <SelectField className="ui-select--player" ariaLabel="播放倍速" value={String(media.rate)} dropdownMatchSelectWidth={false} getPopupContainer={() => document.fullscreenElement instanceof HTMLElement ? document.fullscreenElement : document.body} onChange={value => {
        if (videoRef.current) videoRef.current.playbackRate = Number(value)
      }} options={[0.5, 0.75, 1, 1.25, 1.5, 2].map(rate => ({ value: String(rate), label: `${rate} 倍` }))} />
      <button type="button" className="player-icon-button" onClick={fullscreen} aria-label="全屏" title="全屏"><Maximize size={18} aria-hidden="true" /></button>
      {error && <span className="player-control-error" role="alert">{error}</span>}
    </div>
  )
}
