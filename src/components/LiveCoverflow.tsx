import { useEffect, useRef } from 'react'
import { ExternalLink, Play } from 'lucide-react'

export type LiveCoverflowSlide = {
  id: string
  title: string
  cover: string
  status?: string
  kind: 'live' | 'scheduled' | 'replay' | 'preview'
  href?: string
  replayAvailable?: boolean
}

type Props = {
  slides: LiveCoverflowSlide[]
  selectedId: string
  onSelect: (id: string) => void
  onOpenReplay: (id: string) => void
}

export default function LiveCoverflow({ slides, selectedId, onSelect, onOpenReplay }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const wheelState = useRef({ delta: 0, lastEventAt: 0, lastSwitchAt: Number.NEGATIVE_INFINITY })
  const count = slides.length
  const selectedIndex = Math.max(0, slides.findIndex((slide) => slide.id === selectedId))
  const move = (step: number) => onSelect(slides[(selectedIndex + step + count) % count].id)

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || count < 2) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1)
      if (!delta) return
      event.preventDefault()
      const now = performance.now()
      const state = wheelState.current
      if (now - state.lastEventAt > 180 || Math.sign(delta) !== Math.sign(state.delta)) state.delta = 0
      state.lastEventAt = now
      if (now - state.lastSwitchAt < 450) return
      state.delta += delta
      if (Math.abs(state.delta) < 50) return
      state.delta = 0
      state.lastSwitchAt = now
      onSelect(slides[(selectedIndex + Math.sign(delta) + count) % count].id)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [count, onSelect, selectedIndex, slides])

  return <div className="live-coverflow" role="region" aria-roledescription="轮播" aria-label="直播封面">
    <div className="live-coverflow-stage" ref={stageRef} tabIndex={0} onKeyDown={(event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        if (count > 1) move(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }}>
      {slides.map((slide, index) => {
        let offset = (index - selectedIndex + count) % count
        if (offset > count / 2) offset -= count
        const distance = Math.abs(offset)
        if (distance > 3) return null
        const active = index === selectedIndex
        const preview = slide.kind === 'preview'
        const spread = offset * 100 + (distance === 3 ? Math.sign(offset) * 5 : 0)
        const content = <>
          <img src={slide.cover} alt={preview ? `直播示意封面 ${index + 1}` : `直播示意封面：${slide.title}`} draggable={false} loading={active ? 'eager' : 'lazy'} />
          {!preview && <span className={`live-coverflow-badge live-coverflow-badge-${slide.kind}`}>{slide.status}</span>}
          {!preview && (slide.href || slide.replayAvailable) && <span className="live-coverflow-play" aria-hidden="true">{slide.kind === 'replay' ? <Play /> : <ExternalLink />}</span>}
          {active && !preview && <span className="live-coverflow-image-hint">{slide.kind === 'replay' ? slide.replayAvailable ? '点击播放课程回放' : '回放待上传' : slide.href ? '点击封面进入直播' : '直播入口待配置'}</span>}
        </>
        const style = {
          zIndex: 10 - distance,
          transform: `translate(-50%, -50%) translateX(${spread}%) translateZ(${-distance * 95}px) rotateY(${-offset * 9}deg) scale(${[1, .8, .75, .7][distance]})`,
        }
        const className = `live-coverflow-card${active ? ' is-active' : ''}`
        return slide.href
          ? <a key={slide.id} className={className} style={style} href={slide.href} target="_blank" rel="noopener noreferrer" onClick={() => onSelect(slide.id)} aria-label={`新窗口进入直播：${slide.title}`}>{content}</a>
          : <button key={slide.id} className={className} style={style} type="button" onClick={() => { onSelect(slide.id); if (slide.replayAvailable) onOpenReplay(slide.id) }} aria-label={preview ? `查看第 ${index + 1} 张直播示意封面` : slide.replayAvailable ? `播放课程回放：${slide.title}` : slide.kind === 'replay' ? `课程回放待上传：${slide.title}` : `直播入口待配置：${slide.title}`}>{content}</button>
      })}
    </div>
    {count > 1 && <div className="live-coverflow-progress" role="group" aria-label="直播封面进度">
      {slides.map((slide, index) => <button key={slide.id} type="button" className={index === selectedIndex ? 'is-active' : ''} aria-label={`查看第 ${index + 1} 张：${slide.title}`} aria-current={index === selectedIndex ? 'step' : undefined} onClick={() => onSelect(slide.id)} />)}
      <span className="sr-only" aria-live="polite">第 {selectedIndex + 1} 张，共 {count} 张</span>
    </div>}
  </div>
}
