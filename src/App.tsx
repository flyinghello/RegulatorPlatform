import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, Bot, Building2, ChevronRight, ExternalLink,
  GraduationCap, Library, Map, Maximize, Play, Sparkles,
  Star, Trophy, Users, Video,
} from 'lucide-react'
import AccountMenu from './components/AccountMenu'
import DraggableAssistant from './components/DraggableAssistant'
import { createClientId } from './lib/client-id'
import { assistantController } from './components/assistant-controller'
import VideoControls from './components/VideoControls'
import './components/museum-links.css'
import LiveCoverflow, { type LiveCoverflowSlide } from './components/LiveCoverflow'
import LibraryChat from './components/library/LibraryChat'
import LibraryBookPage from './components/library/LibraryBookPage'
import { MUSEUM_FLOORS, readMuseumVideos, type MuseumVideo } from './components/museum-data'
import { AuthGate, type Session } from './features/auth/AuthGate'
import QuestExperience, { preloadQuests } from './features/assessment/QuestExperience'
import { AnalyticsPanel, GrowthPanel, preloadRecords, preloadBadges } from './features/records/RecordsPanel'
import { QuestProgressCard } from './features/records/QuestProgressCard'
import { NavigationStack, useNavigationStack, type AppRoute } from './navigation/NavigationStack'
import { routeHash } from './navigation/stack-model'
import { LearningProvider, useLearningQueue, usePendingLearningCount } from './features/LearningProvider'
import { attachPlaybackTracker } from './features/learning/playback-tracker'

type PageKey = 'home' | 'live' | 'player' | 'explain' | 'qa' | 'quest' | 'analytics' | 'growth' | 'admin'
type Navigate = (page: PageKey) => void

const NavigationContext = createContext<Navigate>(() => undefined)
const AdminPage = lazy(() => import('./components/AdminPage'))
const AccountContext = createContext<{ session: Session; logout: () => Promise<void> } | null>(null)
const AssistantVisibilityContext = createContext<{ visible: boolean; toggle: () => void }>({ visible: true, toggle: () => undefined })

function platformLiveHref(id: string) { return `/#live/${encodeURIComponent(id)}` }
function liveJoinEndpoint(id: string) { return `/api/v1/live-events/${encodeURIComponent(id)}/join` }
type SessionKind = 'live' | 'scheduled' | 'replay'
type SessionView = 'schedule' | 'replays'
type LearningSession = {
  id: string
  kind: SessionKind
  time: string
  title: string
  instructor: string
  detail: string
  url?: string
  startTime?: string
  endTime?: string
  courseId?: string
  courseVersion?: number
  coverUrl?: string
}

const liveCovers = [
  '/assets/live-covers/clinical-training.webp',
  '/assets/live-covers/ethics-workshop.webp',
  '/assets/live-covers/data-workshop.webp',
  '/assets/live-covers/research-discussion.webp',
  '/assets/live-covers/safety-monitoring.webp',
  '/assets/live-covers/trial-operations.webp',
  '/assets/live-covers/research-symposium.webp',
]
const livePreviewSlides: LiveCoverflowSlide[] = liveCovers.map((cover, index) => ({
  id: `preview-${index}`,
  title: `直播示意封面 ${index + 1}`,
  cover,
  kind: 'preview',
}))

function replayIsAvailable(session: LearningSession) {
  return Boolean(session.url && /^(https?:\/\/|\/api\/v1\/replay-media\/)/.test(session.url))
}


// 页面文字全部保留为真实 DOM，集中在数据与 JSX 中，可直接编辑，不烘进图片。
const copy = {
  brand: 'KIKI法规空间',
  subtitle: '法规学习平台',
  places: [
    { title: '临研直播间', note: '内部直播、预约与回放', page: 'live' as const, position: 1, icon: Video },
    { title: '专题讲解', note: '临床研发法规与实践课程', page: 'explain' as const, position: 3, icon: Bot },
    { title: '法规书架', note: '检索、问答与原文', page: 'qa' as const, position: 4, icon: Library },
    { title: '知识闯关', note: '完成研发培训后的练习', page: 'quest' as const, position: 5, icon: Trophy },
    { title: '学习记录', note: '查看完成情况与待办课程', page: 'analytics' as const, position: 7, icon: GraduationCap },
    { title: '学习勋章', note: '查看已确认的学习里程碑', page: 'growth' as const, position: 8, icon: Star },
  ],
}
const navItems = [
  { page: 'home' as const, label: '工作台', icon: Map },
  ...copy.places.map(({ page, title, icon }) => ({ page, label: title, icon })),
]

function toggleFullscreen() {
  const action = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  void action.catch(() => undefined)
}

function SceneBackground({ night = false }: { night?: boolean }) {
  return <picture className={`scene-background ${night ? 'night' : ''}`} aria-hidden="true">
    <source media="(max-width: 640px) and (orientation: portrait)" srcSet="/assets/learning-city-mobile.jpg?v=dna-mobile-v2" />
    <img src="/assets/learning-city-desktop.jpg?v=genetics-v1" alt="" />
  </picture>
}

function PageHeader({ title, current }: { title: string; current: PageKey }) {
  const navigate = useContext(NavigationContext)
  const navigation = useNavigationStack()
  const account = useContext(AccountContext)
  const assistant = useContext(AssistantVisibilityContext)
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const centerActive = () => {
      const active = nav.querySelector<HTMLButtonElement>('[aria-current="page"]')
      if (active) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - (nav.clientWidth - active.clientWidth) / 2
    }
    centerActive()
    const observer = new ResizeObserver(centerActive)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [current])
  return <header className="topbar">
    {current === 'home'
      ? <button className="brand-mark" type="button" onClick={() => navigate('home')} aria-label="首页"><img src="/assets/platform-doctor-avatar.png" alt="" /></button>
      : <button className="topbar-back" type="button" onClick={navigation.back} aria-label="返回上一页"><ArrowLeft aria-hidden="true" /><span>返回</span></button>}
    <div className="topbar-title"><h1>{copy.brand}</h1></div>
    <nav id="primary-navigation" ref={navRef} className="topbar-nav ui-tabs" aria-label={`${title} · 主要导航`}>{navItems.map(({ page, label, icon: Icon }) => {
      const active = current === page || (current === 'player' && page === 'live')
      return <button key={page} type="button" className={`ui-tab${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => navigate(page)}><Icon aria-hidden="true" /><span>{label}</span></button>
    })}</nav>
    <div className="topbar-tools"><button className="tool-fullscreen" onClick={toggleFullscreen} aria-label="切换全屏"><Maximize /></button><button className="tool-assistant" onClick={assistant.toggle} aria-pressed={assistant.visible} aria-label={assistant.visible ? '隐藏动漫学习助手' : '显示动漫学习助手'}><Sparkles /><span>学习助手</span></button>{account && <AccountMenu session={account.session} onAdmin={() => navigate('admin')} onLogout={account.logout} />}</div>
  </header>
}

function Frame({ current, title, children, night = false, className = '' }: { current: PageKey; title: string; children: React.ReactNode; night?: boolean; className?: string }) {
  const unifiedContent = current === 'live' || current === 'explain' || current === 'qa' || current === 'quest' || current === 'analytics' || current === 'growth'
  return <section className={`page ${className} ${night ? 'page-night' : ''}`}><SceneBackground night={night} /><div className="soft-light" aria-hidden="true" /><PageHeader title={title} current={current} /><main className={`page-content${unifiedContent ? ' page-content--unified' : ''}`}>{children}</main></section>
}

function HomePage() {
  const navigate = useContext(NavigationContext)
  const account = useContext(AccountContext)
  return <Frame current="home" title="KIKI法规空间" className="home-page">
    <section className="home-hero" aria-labelledby="home-hero-title"><div className="home-hero__copy"><h2 id="home-hero-title">在每一次研究中，<br />做更有依据的判断。</h2><p>{copy.subtitle}将法规、课程与实践串成一条清晰的学习路径。</p><div className="home-hero__actions"><button onClick={() => navigate('explain')}>进入专题讲解 <ChevronRight /></button><button onClick={() => navigate('qa')}>查阅法规资料 <ChevronRight /></button></div></div><div className="home-hero__art" aria-hidden="true"><span>研究 · 实践</span><i>伦理审查</i><i>方案设计</i><i>数据管理</i></div></section>
    <section className="home-learning"><div className="home-section-title"><div><span>学习空间</span><h3>六大功能板块</h3></div><small>六个模块 · 一条学习主线</small></div><div className="place-grid" aria-label="研发中心功能入口">{copy.places.map(({ title, note, page, position, icon: Icon }) => <button className={`place-card place-${position}`} key={title} onClick={() => navigate(page)}><span className="place-icon"><Icon /></span><span><strong>{title}</strong><small>{note}</small></span><ChevronRight /></button>)}</div></section>
    {account && <QuestProgressCard key={account.session.id} userId={account.session.id} onOpen={() => navigate('quest')} />}
  </Frame>
}

function SessionTime({ session }: { session: LearningSession }) {
  if (!session.startTime) return /^\d{4}-\d{2}-\d{2}$/.test(session.time) ? <time className="ui-date" dateTime={session.time}>{session.time}</time> : <span>{session.time}</span>
  const [date, start] = session.startTime.split('T')
  const [endDate, end] = session.endTime?.split('T') ?? []
  const sameDay = date === endDate
  return <span className="session-time" aria-label={session.time}>
    <span className="session-date">{date}</span>
    <time dateTime={session.startTime}>{start}{sameDay && end ? ` – ${end}` : ''}</time>
    {end && !sameDay && <><span className="session-date">至 {endDate}</span><time dateTime={session.endTime}>{end}</time></>}
  </span>
}

function LivePage({ onOpenReplay, joinEventId }: { onOpenReplay: (session: LearningSession) => void; joinEventId?: string }) {
  const [savedSessions, setSavedSessions] = useState<LearningSession[]>([])
  const [replays, setReplays] = useState<LearningSession[]>([])
  const [view, setView] = useState<SessionView>('schedule')
  const [selectedId, setSelectedId] = useState('')
  const [previewId, setPreviewId] = useState(livePreviewSlides[Math.floor(livePreviewSlides.length / 2)].id)
  const [reservedIds, setReservedIds] = useState<string[]>([])
  const [notice, setNotice] = useState('正在同步…')
  const [loading, setLoading] = useState(true)
  const error = notice === '同步失败，请刷新重试'
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (joinEventId) window.location.replace(liveJoinEndpoint(joinEventId))
  }, [joinEventId])
  useEffect(() => {
    const controller = new AbortController()
    const read = async (path: string) => {
      const res = await fetch('/api/v1' + path, { credentials: 'include', signal: controller.signal })
      if (!res.ok) throw new Error('同步失败，请刷新重试')
      return res.json()
    }
    const localTime = (value: string) => {
      const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value))
      return parts.replace(' ', 'T')
    }
    const load = async () => {
      try {
        const [events, courses] = await Promise.all([read('/live-events'), read('/courses')]) as [
          { id: string; title: string; speaker: string; description: string; start_at: string; end_at: string; url: string; cover_url?: string | null; reserved: boolean; live_status: 'scheduled' | 'live'; replay_course_id?: string }[],
          { id: string; title: string; version: number; media_url: string; speaker?: string; topic?: string; description?: string }[]
        ]
        if (controller.signal.aborted) return
        setSavedSessions(events.map((item) => ({
          id: item.id, kind: item.live_status, title: item.title, instructor: item.speaker,
          detail: item.description, url: item.url, time: localTime(item.start_at).replace('T', ' '),
          startTime: localTime(item.start_at), endTime: localTime(item.end_at), coverUrl: item.cover_url ?? undefined,
        })))
        setReservedIds(events.filter((item) => item.reserved).map((item) => item.id))
        setReplays(courses.map((item) => {
          const live = events.find((event) => event.replay_course_id === item.id)
          return { id: item.id, courseId: item.id, courseVersion: item.version, kind: 'replay', url: item.media_url,
            title: item.title, instructor: item.speaker || live?.speaker || '暂未填写',
            time: live ? localTime(live.end_at).split('T')[0] : '已发布',
            detail: [item.topic, item.description || live?.description, !item.media_url?.trim() ? '视频待上传' : ''].filter(Boolean).join(' · ') || '课程回放' }
        }))
        setNotice('')
      } catch { if (!controller.signal.aborted) setNotice('同步失败，请刷新重试') }
      finally { if (!controller.signal.aborted) setLoading(false) }
    }
    void load()
    const refresh = () => { if (document.visibilityState === 'visible') void load() }
    window.addEventListener('focus', refresh)
    const interval = window.setInterval(refresh, 30_000)
    return () => { controller.abort(); window.removeEventListener('focus', refresh); window.clearInterval(interval) }
  }, [])
  const sessions = view === 'schedule' ? savedSessions : replays
  const selected = sessions.find((session) => session.id === selectedId) ?? sessions[0]
  const slides: LiveCoverflowSlide[] = sessions.map((session, index) => ({
    id: session.id,
    title: session.title,
    cover: session.coverUrl || liveCovers[index % liveCovers.length],
    status: session.kind === 'live' ? '直播中' : session.kind === 'scheduled' ? '即将开播' : '课程回放',
    kind: session.kind,
    href: session.kind !== 'replay' && session.url ? platformLiveHref(session.id) : undefined,
    replayAvailable: session.kind === 'replay' && replayIsAvailable(session),
  }))
  const switchView = () => {
    const nextView = view === 'schedule' ? 'replays' : 'schedule'
    setView(nextView)
    setSelectedId((nextView === 'schedule' ? savedSessions : replays)[0]?.id ?? '')
  }
  const toggleReserved = async (id: string) => {
    if (busy) return
    setBusy(true)
    const reserved = reservedIds.includes(id)
    try {
      const res = await fetch('/api/v1/live-events/' + encodeURIComponent(id) + '/reservation', {
        method: reserved ? 'DELETE' : 'PUT', credentials: 'include',
      })
      if (!res.ok) throw new Error()
      setReservedIds((items) => reserved ? items.filter((item) => item !== id) : [...items, id])
      setNotice('')
    } catch { setNotice('预约同步失败，请重试') }
    finally { setBusy(false) }
  }

  return <Frame current="live" title="法规学习直播" className="live-page">
    <section className="live-showcase" aria-label={view === 'schedule' ? '直播安排' : '课程回放'}>
      <header className="live-showcase-heading">
        <div><span>{view === 'schedule' ? '直播安排' : '往期回放'}</span><h2>{view === 'schedule' ? '法规学习直播' : '往期课程回放'}</h2>{sessions.length > 0 && <p>切换封面查看场次；图片为临时示意画面，后续可替换为直播截图。</p>}</div>
        <button type="button" onClick={switchView}>{view === 'schedule' ? <Play size={17} fill="currentColor" aria-hidden="true" /> : <ArrowLeft size={18} aria-hidden="true" />}{view === 'schedule' ? '查看往期回放' : '返回直播安排'}</button>
      </header>
      <LiveCoverflow slides={selected && !loading ? slides : livePreviewSlides} selectedId={selected && !loading ? selected.id : previewId} onSelect={selected && !loading ? setSelectedId : setPreviewId} onOpenReplay={(id) => { const replay = sessions.find((item) => item.id === id); if (replay && replayIsAvailable(replay)) onOpenReplay(replay) }} />
      {selected && !loading ? <>
        <div className="live-selected" aria-live="polite">
          <span className={`status status-${selected.kind}`}>{selected.kind === 'live' ? '直播中' : selected.kind === 'scheduled' ? '直播预告' : '课程回放'}</span>
          <h3>{selected.title}</h3>
          <p className="live-selected-description">{selected.detail}</p>
          <dl className="live-selected-meta"><div><dt>主讲人</dt><dd>{selected.instructor}</dd></div><div><dt>{selected.kind === 'replay' ? '回放日期' : '直播时间'}</dt><dd><SessionTime session={selected} /></dd></div></dl>
          <div className="live-selected-actions">
            {selected.kind !== 'replay' && selected.url && <a className="primary" href={platformLiveHref(selected.id)} target="_blank" rel="noopener noreferrer"><ExternalLink />进入直播链接</a>}
            {selected.kind === 'scheduled' && <button type="button" className="live-reserve-action" disabled={busy} onClick={() => void toggleReserved(selected.id)}>{reservedIds.includes(selected.id) ? '取消预约' : '预约直播'}</button>}
            {selected.kind === 'replay' && <button type="button" className="primary" disabled={!replayIsAvailable(selected)} onClick={() => onOpenReplay(selected)}><Play />{replayIsAvailable(selected) ? '播放课程回放' : '回放待上传'}</button>}
          </div>
          <p className="live-entry-hint">{selected.kind === 'replay' ? replayIsAvailable(selected) ? '点击封面或播放按钮，将在新窗口打开课程回放。' : '课程回放尚未上传。' : selected.url ? '点击封面或“进入直播链接”，将在新窗口打开后台预设的直播地址；未开播时请以直播平台提示为准。' : '直播入口尚未配置，请联系管理员。'}</p>
          {notice && <p className="live-feedback" role={notice.includes('失败') ? 'alert' : 'status'}>{notice}</p>}
        </div>
      </> : <div className="live-preview-caption" role="status">
        <h3>{loading ? '正在加载直播安排…' : error ? '暂时无法加载内容' : view === 'schedule' ? '暂无直播安排' : '暂无课程回放'}</h3>
        {(loading || error) && <p>{loading ? '正在获取最新内容。' : '请稍后刷新重试。'}</p>}
        {!loading && !error && <dl className="live-selected-meta live-preview-meta"><div><dt>主讲人</dt><dd>待公布</dd></div><div><dt>直播时间</dt><dd>待公布</dd></div><div><dt>直播入口</dt><dd>发布后开放</dd></div></dl>}
      </div>}
    </section>
    {sessions.length > 0 && <section className="schedule-list">
      <div className="section-title"><div><span>场次列表</span><h3>{view === 'schedule' ? '全部直播场次' : '全部回放课程'}</h3></div><span className="live-programme-count">{sessions.length} 场</span></div>
      <div className="session-list">{sessions.map((session) => {
        const isReserved = reservedIds.includes(session.id)
        return <article className={selected.id === session.id ? 'active' : ''} key={session.id}>
          <button className="session-select" onClick={() => setSelectedId(session.id)} aria-pressed={selected.id === session.id}><SessionTime session={session} /><span><strong>{session.title}</strong><small>讲师：{session.instructor}</small></span></button>
          {session.kind === 'scheduled' ? <button type="button" className="session-action" disabled={busy} onClick={() => void toggleReserved(session.id)}>{isReserved ? '已预约' : '预约'}</button> : session.kind === 'replay' ? <button type="button" className="session-action" disabled={!replayIsAvailable(session)} onClick={() => onOpenReplay(session)} aria-label={`播放课程回放：${session.title}`}>回放</button> : <a className="session-action" href={platformLiveHref(session.id)} target="_blank" rel="noopener noreferrer" aria-label={`进入直播：${session.title}`}>进入</a>}
        </article>
      })}</div>
    </section>}
  </Frame>
}

type CheckpointState = 'active' | 'submitted'
type PublishedCourse = { id: string; title: string; version: number; media_url: string }
type CourseVersion = { course_id: string; version: number; title: string; media_url: string; subtitles_url?: string | null }
type CourseCheckpoint = { id: string; mediaAtMs: number; position: number; stem: string; type: 'single' | 'multiple' | 'judgement' | 'text'; options: { id: string; text: string }[]; required: boolean; status: 'active' | 'answered' | 'skipped' | null; hintLevel: number; hasHints?: boolean; explanation?: string; correct?: boolean | null; answer?: string[]; submittedAnswer?: string[] }

function courseApiError(response: Response, fallback: string) {
  return response.json().catch(() => null).then((body: { detail?: string } | null) => new Error(body?.detail || fallback))
}

function PlayerPage({ lesson }: { lesson: LearningSession }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoStageRef = useRef<HTMLDivElement>(null)
  const queue = useLearningQueue()
  const pendingCount = usePendingLearningCount()
  const pauseAbortRef = useRef<AbortController | null>(null)
  const pauseFlowRef = useRef(0)
  const [videoError, setVideoError] = useState(false)
  const [checkpoint, setCheckpoint] = useState<CheckpointState | null>(null)
  const [mascotArriving, setMascotArriving] = useState(false)
  const [mascotReturning, setMascotReturning] = useState(false)
  const [hintLevel, setHintLevel] = useState(0)
  const [response, setResponse] = useState<string[]>([])
  const [checkpointError, setCheckpointError] = useState('')
  const [checkpointBusy, setCheckpointBusyState] = useState(false)
  const checkpointBusyRef = useRef(false)
  const setCheckpointBusy = (value: boolean) => { checkpointBusyRef.current = value; setCheckpointBusyState(value) }
  const [hint, setHint] = useState('')
  const hintRequest = useRef<string | null>(null)
  const checkpointList = useRef<CourseCheckpoint[]>([])
  const [checkpointSnapshot, setCheckpointSnapshot] = useState<CourseCheckpoint[]>([])
  const updateCheckpoints = (items: CourseCheckpoint[]) => {
    checkpointList.current = items
    setCheckpointSnapshot(items)
  }
  const checkpointSession = useRef(0)
  const [course, setCourse] = useState<CourseVersion | null>(null)
  const [courseLoading, setCourseLoading] = useState(true)
  const [courseError, setCourseError] = useState('')
  const [courseCheckpoint, setCourseCheckpoint] = useState<CourseCheckpoint | null>(null)
  const activated = useRef(false)
  const loadedLesson = useRef<string | null>(null)
  useEffect(() => {
    const video = videoRef.current
    if (!video || !course || courseLoading || courseError || videoError) return
    return attachPlaybackTracker(video, segment => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) return
      queue.enqueue(course.course_id, {
        ...segment,
        course_version: course.version,
        duration_ms: Math.round(video.duration * 1000),
      })
    })
  }, [course, courseLoading, courseError, videoError, queue])
  useEffect(() => {
    const lessonKey = `${lesson.id}:${lesson.courseId ?? ''}:${lesson.courseVersion ?? ''}`
    // Activity reconnects effects on return; a loaded course keeps its video DOM and answers.
    if (loadedLesson.current === lessonKey) return
    checkpointSession.current += 1
    const controller = new AbortController()
    setCourseLoading(true)
    setCourseError('')
    setCourse(null)
    setCourseCheckpoint(null)
    setVideoError(false)
    setCheckpoint(null)
    updateCheckpoints([])
    setCheckpointError('')
    setCheckpointBusy(false)
    setResponse([])
    setHintLevel(0)
    activated.current = false
    const load = async () => {
      try {
        let courseId = lesson.courseId
        let version = lesson.courseVersion
        if (!courseId || !version) {
          const response = await fetch('/api/v1/courses', { credentials: 'include', signal: controller.signal })
          if (!response.ok) throw await courseApiError(response, '无法加载已发布课程')
          const published = await response.json() as PublishedCourse[]
          const selected = published.find((item) => item.id === courseId) ?? published[0]
          if (!selected) throw new Error('暂无已发布课程，请等待管理员发布课程回放。')
          courseId = selected.id
          version = selected.version
        }
        const response = await fetch(`/api/v1/courses/${encodeURIComponent(courseId)}/versions/${encodeURIComponent(String(version))}`, { credentials: 'include', signal: controller.signal })
        if (!response.ok) throw await courseApiError(response, '无法加载课程版本')
        const versionData = await response.json() as CourseVersion
        if (!versionData.media_url?.trim()) throw new Error('该课程版本尚未配置可播放媒体。')
        if (controller.signal.aborted) return
        setCourse(versionData)
        const checkpointResponse = await fetch(`/api/v1/courses/${encodeURIComponent(versionData.course_id)}/versions/${encodeURIComponent(String(versionData.version))}/checkpoints`, { credentials: 'include', signal: controller.signal })
        if (!checkpointResponse.ok) throw await courseApiError(checkpointResponse, '无法加载随堂题，请刷新重试')
        const data = await checkpointResponse.json() as { checkpoints: CourseCheckpoint[] }
        if (!controller.signal.aborted) {
          updateCheckpoints(data.checkpoints.slice().sort((a, b) => a.mediaAtMs - b.mediaAtMs || a.position - b.position))
          loadedLesson.current = lessonKey
        }
      } catch (cause) {
        if (!controller.signal.aborted) setCourseError(cause instanceof Error ? cause.message : '无法加载课程回放')
      } finally {
        if (!controller.signal.aborted) setCourseLoading(false)
      }
    }
    void load()
    return () => { controller.abort(); checkpointSession.current += 1 }
  }, [lesson.courseId, lesson.courseVersion, lesson.id])
  useEffect(() => () => {
    pauseFlowRef.current += 1
    pauseAbortRef.current?.abort()
    setMascotArriving(false)
    setMascotReturning(false)
  }, [lesson.id])
  useEffect(() => {
    if (!checkpoint) return
    document.getElementById('checkpoint-title')?.focus()
  }, [checkpoint, courseCheckpoint?.id])
  useEffect(() => {
    const leaveNativeVideoFullscreen = () => {
      // A video-only fullscreen surface cannot show DOM siblings such as the
      // 学习医生或随堂题。全屏应保留在文档级，以便两者可见。
      if (document.fullscreenElement === videoRef.current) void document.exitFullscreen().catch(() => undefined)
    }
    document.addEventListener('fullscreenchange', leaveNativeVideoFullscreen)
    return () => document.removeEventListener('fullscreenchange', leaveNativeVideoFullscreen)
  }, [])

  const pauseAfterMascotArrives = async (attempt = 0) => {
    const player = videoRef.current
    const stage = videoStageRef.current
    if (!player || !stage) return
    pauseAbortRef.current?.abort()
    const controller = new AbortController()
    pauseAbortRef.current = controller
    const flowId = ++pauseFlowRef.current
    const rect = stage.getBoundingClientRect()
    let timedOut = false
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort() }, 8_000)
    setMascotArriving(true)
    try {
      // The controller clamps this viewport-relative point for small screens.
      // If the motion is unavailable, cancelled, or times out, we still honour
      // the learning pause instead of letting the checkpoint be skipped.
      // Park to the left of the centred question panel, aligned with the
      // player's vertical centre. These are button top-left coordinates.
      const mascotRect = document.querySelector('.draggable-assistant')?.getBoundingClientRect()
      const mascotWidth = mascotRect?.width ?? 132
      const mascotHeight = mascotRect?.height ?? mascotWidth
      const panelWidth = Math.min(560, window.innerWidth - 32)
      const panelLeft = (window.innerWidth - panelWidth) / 2
      const hasLeftRoom = panelLeft >= mascotWidth + 20
      const target = hasLeftRoom
        ? { x: panelLeft - mascotWidth - 20, y: rect.top + (rect.height - mascotHeight) / 2 }
        : { x: rect.left + 18, y: rect.top + 18 }
      const result = await assistantController.flyTo(target, { signal: controller.signal }).catch(() => ({ status: 'unavailable' as const }))
      if (flowId !== pauseFlowRef.current || videoRef.current !== player) return
      if (result.status !== 'completed' && !timedOut && result.status !== 'unavailable' && attempt === 0) {
        // A hover or accidental drag can supersede the flight. Retry once so a
        // 低优先级学习医生动画不应导致视频提前暂停。
        void pauseAfterMascotArrives(1)
        return
      }
      player.pause()
      setCheckpoint((current) => current === 'submitted' ? current : 'active')
    } finally {
      window.clearTimeout(timeout)
      if (flowId === pauseFlowRef.current) setMascotArriving(false)
    }
  }
  const checkpointRequest = async (id: string, action: string, body?: object) => {
    const result = await fetch(`/api/v1/checkpoints/${encodeURIComponent(id)}/${action}`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!result.ok) throw await courseApiError(result, '题目操作失败，请重试')
    return result.json()
  }
  const activateRemote = async (item: CourseCheckpoint) => {
    const session = checkpointSession.current
    setCheckpointBusy(true)
    setCheckpointError('')
    try {
      const data = await checkpointRequest(item.id, 'activate') as { checkpoint: CourseCheckpoint }
      if (session !== checkpointSession.current) return
      setCourseCheckpoint(data.checkpoint)
      setHintLevel(data.checkpoint.hintLevel)
      if (data.checkpoint.status === 'answered' || data.checkpoint.status === 'skipped') {
        updateCheckpoints(checkpointList.current.map((entry) => entry.id === item.id ? data.checkpoint : entry))
        setCheckpoint('submitted')
      }
    } catch (cause) {
      if (session !== checkpointSession.current) return
      setCheckpointError(cause instanceof Error ? cause.message : '无法激活题目，请重试')
    } finally { if (session === checkpointSession.current) setCheckpointBusy(false) }
  }
  const activateCheckpoint = (time: number, animate = true) => {
    if (activated.current) return
    const item = checkpointList.current.find((entry) => entry.status !== 'answered' && entry.status !== 'skipped' && entry.mediaAtMs <= time * 1000)
    if (!item) return
    activated.current = true
    setCourseCheckpoint(item)
    setResponse([])
    setHint('')
    hintRequest.current = null
    setHintLevel(item.hintLevel)
    void activateRemote(item)
    if (animate) void pauseAfterMascotArrives()
    else {
      videoRef.current?.pause()
      setCheckpoint('active')
    }
  }
  const submit = async () => {
    if (!courseCheckpoint || !response.some(value => value.trim()) || checkpointBusyRef.current) return
    const session = checkpointSession.current
    setCheckpointBusy(true)
    setCheckpointError('')
    try {
      const { checkpoint: completed } = await checkpointRequest(courseCheckpoint.id, 'answer', { answer: response }) as { checkpoint: CourseCheckpoint }
      if (session !== checkpointSession.current) return
      updateCheckpoints(checkpointList.current.map((item) => item.id === completed.id ? completed : item))
      setCourseCheckpoint(completed)
      setCheckpoint('submitted')
    } catch (cause) { if (session === checkpointSession.current) setCheckpointError(cause instanceof Error ? cause.message : '提交失败，请重试') }
    finally { if (session === checkpointSession.current) setCheckpointBusy(false) }
  }
  const requestHint = async () => {
    if (!courseCheckpoint || checkpointBusyRef.current) return
    const session = checkpointSession.current
    setCheckpointBusy(true)
    setCheckpointError('')
    hintRequest.current ??= createClientId()
    try {
      const data = await checkpointRequest(courseCheckpoint.id, 'hint', { request_id: hintRequest.current }) as { hintLevel: number; hint: string }
      if (session !== checkpointSession.current) return
      setHintLevel(data.hintLevel)
      setHint(data.hint)
      hintRequest.current = null
    } catch (cause) { if (session === checkpointSession.current) setCheckpointError(cause instanceof Error ? cause.message : '提示获取失败，请重试') }
    finally { if (session === checkpointSession.current) setCheckpointBusy(false) }
  }
  const skip = async () => {
    if (!courseCheckpoint || courseCheckpoint.required || checkpointBusyRef.current) return
    const session = checkpointSession.current
    setCheckpointBusy(true)
    setCheckpointError('')
    try {
      await checkpointRequest(courseCheckpoint.id, 'skip')
      if (session !== checkpointSession.current) return
      updateCheckpoints(checkpointList.current.map((item) => item.id === courseCheckpoint.id ? { ...item, status: 'skipped' } : item))
      continueLearning()
    } catch (cause) { if (session === checkpointSession.current) setCheckpointError(cause instanceof Error ? cause.message : '跳过失败，请重试') }
    finally { if (session === checkpointSession.current) setCheckpointBusy(false) }
  }
  const continueLearning = async () => {
    setCheckpoint(null)
    setCourseCheckpoint(null)
    activated.current = false
    const player = videoRef.current
    if (player) {
      const next = checkpointList.current.find(item => item.status !== 'answered' && item.status !== 'skipped' && item.mediaAtMs <= player.currentTime * 1000)
      if (next && next.mediaAtMs === courseCheckpoint?.mediaAtMs) activateCheckpoint(player.currentTime, false)
    }
    if (activated.current) return
    // Different groups start a fresh trip from the dock, even if playback
    // passed another point while the previous arrival animation was running.
    activated.current = true
    const session = checkpointSession.current
    pauseAbortRef.current?.abort()
    const controller = new AbortController()
    pauseAbortRef.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 8_000)
    setMascotReturning(true)
    await assistantController.returnHome({ signal: controller.signal }).catch(() => undefined)
    window.clearTimeout(timeout)
    if (session !== checkpointSession.current || videoRef.current !== player) return
    setMascotReturning(false)
    activated.current = false
    void player?.play().catch(() => undefined)
  }
  const togglePlayback = () => {
    const player = videoRef.current
    if (!player || activated.current) return
    if (player.paused) void player.play().catch(() => undefined)
    else player.pause()
  }
  const seekPlayback = (nextTime: number) => {
    const player = videoRef.current
    if (!player || activated.current || !Number.isFinite(nextTime)) return
    player.currentTime = nextTime
    activateCheckpoint(nextTime)
  }
  return <Frame current="player" title="课程回放" className="player-page" night>
    <section className="video-shell">
      <div className="video-meta"><span>回放</span><strong>{course?.title ?? lesson.title}</strong><small><Users /> {lesson.instructor} · {course ? `课程 ${course.course_id} · 版本 ${course.version}` : '正在读取课程版本'}</small></div>
      <div className="video-stage" ref={videoStageRef}>{courseLoading ? <div className="video-error" role="status"><Video /><strong>正在加载已发布课程…</strong></div> : courseError ? <div className="video-error" role="alert"><Video /><strong>课程暂时无法打开</strong><span>{courseError}</span></div> : videoError ? <div className="video-error" role="alert"><Video /><strong>视频暂时无法在站内播放</strong><span>请检查视频格式，或使用下方入口打开原回放。</span></div> : course && <video ref={videoRef} key={`${course.course_id}-${course.version}`} src={course.media_url} playsInline disablePictureInPicture preload="metadata" onError={() => setVideoError(true)} onPlay={(event) => { if (activated.current) { event.currentTarget.pause(); return } activateCheckpoint(event.currentTarget.currentTime) }} onSeeking={(event) => activateCheckpoint(event.currentTarget.currentTime)} onTimeUpdate={(event) => activateCheckpoint(event.currentTarget.currentTime)} aria-label={`${course.title}课程视频`}>您的浏览器不支持 HTML5 视频播放。</video>} {course && !courseLoading && !courseError && !videoError && <VideoControls videoRef={videoRef} onTogglePlayback={togglePlayback} onSeek={seekPlayback} onFullscreen={toggleFullscreen} />}{mascotArriving && <p className="mascot-pause-status" role="status">小精灵正在前往播放器…</p>}{mascotReturning && <p className="mascot-pause-status" role="status">小精灵正在返回停靠点…</p>}</div>
      {course && /^https?:\/\//.test(course.media_url) && <p className="sync-notice"><a href={course.media_url} target="_blank" rel="noopener noreferrer" onClick={() => videoRef.current?.pause()}>打开原回放页面</a> · 在外部页面观看暂不计入平台学习时长。</p>}
      {pendingCount > 0 && <p className="sync-notice" role="status">有 {pendingCount} 条学习记录等待同步，连接恢复后会自动重试。<button type="button" onClick={() => void queue.flush()}>立即同步</button></p>}
    </section>
    {checkpoint && courseCheckpoint && <section className="checkpoint-panel" role="dialog" aria-modal="true" aria-labelledby="checkpoint-title">
      <span>随堂提问 · 已暂停 · 第 {checkpointSnapshot.filter(item => item.mediaAtMs === courseCheckpoint.mediaAtMs).findIndex(item => item.id === courseCheckpoint.id) + 1} / {checkpointSnapshot.filter(item => item.mediaAtMs === courseCheckpoint.mediaAtMs).length} 题</span>
      <h2 id="checkpoint-title" tabIndex={-1}>{courseCheckpoint.stem}</h2>
      {checkpointError && <p role="alert">{checkpointError}<button type="button" disabled={checkpointBusy} onClick={() => void activateRemote(courseCheckpoint)}>重新连接题目</button></p>}
      {checkpoint === 'active' ? <>
        {courseCheckpoint.type === 'text' ? <label>你的回答<textarea maxLength={8000} disabled={checkpointBusy} value={response[0] ?? ''} onChange={event => setResponse([event.target.value])} placeholder="请输入你的回答" /></label> : <fieldset disabled={checkpointBusy}><legend>{courseCheckpoint.type === 'multiple' ? '请选择所有正确答案' : '请选择一个答案'}</legend>
          {courseCheckpoint.options.map((option) => <label key={option.id}><input type={courseCheckpoint.type === 'multiple' ? 'checkbox' : 'radio'} name="checkpoint-option" checked={response.includes(option.id)} onChange={() => setResponse((previous) => courseCheckpoint.type === 'multiple' ? previous.includes(option.id) ? previous.filter((id) => id !== option.id) : [...previous, option.id] : [option.id])} />{option.text}</label>)}
        </fieldset>}
        {hint && <p className="checkpoint-hint">提示 {hintLevel}：{hint}</p>}
        <div>{courseCheckpoint.hasHints !== false && <button type="button" onClick={() => void requestHint()} disabled={checkpointBusy || hintLevel >= 3}>给我提示（{hintLevel}/3）</button>}
          {!courseCheckpoint.required && <button type="button" disabled={checkpointBusy} onClick={() => void skip()}>跳过此题</button>}
          <button className="checkpoint-primary" type="button" onClick={() => void submit()} disabled={checkpointBusy || !response.some(value => value.trim())}>{checkpointBusy ? '正在处理…' : '提交作答'}</button></div>
      </> : <>
        <p className="checkpoint-answer">{courseCheckpoint.status === 'skipped' ? '此题已跳过。' : courseCheckpoint.type === 'text' ? '你的回答已保存。' : courseCheckpoint.correct ? '回答正确，作答已保存。' : '作答已保存，请查看参考答案。'}</p>
        {courseCheckpoint.type === 'text' && courseCheckpoint.submittedAnswer?.length ? <p>你的回答：{courseCheckpoint.submittedAnswer.join('\n')}</p> : null}
        {!!courseCheckpoint.answer?.length && <p>参考答案：{courseCheckpoint.type === 'text' ? courseCheckpoint.answer.join('\n') : courseCheckpoint.options.filter((option) => courseCheckpoint.answer?.includes(option.id)).map((option) => option.text).join('；')}</p>}
        {courseCheckpoint.explanation && <p>{courseCheckpoint.explanation}</p>}
        <button className="checkpoint-primary" type="button" onClick={continueLearning}>{checkpointSnapshot.some(item => item.mediaAtMs === courseCheckpoint.mediaAtMs && item.id !== courseCheckpoint.id && item.status !== 'answered' && item.status !== 'skipped') ? '下一题' : '继续播放'}</button>
      </>}
    </section>}
  </Frame>
}

function ExplainPage({ hallId, floor = 1 }: { hallId?: string; floor?: number }) {
  const navigation = useNavigationStack()
  const queue = useLearningQueue()
  const [expandedFloor, setExpandedFloor] = useState<number | null>()
  const [videos, setVideos] = useState<MuseumVideo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [failedVideoId, setFailedVideoId] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const videoRef = useRef<HTMLVideoElement>(null)
  const selected = hallId ? videos.find((video) => video.id === hallId) : videos.find((video) => video.floor === floor)
  const active = selected?.floor ?? floor
  const openFloor = expandedFloor === undefined ? active : expandedFloor

  const videoError = Boolean(selected && failedVideoId === selected.id)

  useEffect(() => {
    const video = videoRef.current
    if (!video || !selected || videoError) return
    return attachPlaybackTracker(video, segment => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) return
      queue.enqueue(selected.id, { ...segment, course_version: 1, duration_ms: Math.round(video.duration * 1000) }, 'museum')
    })
  }, [queue, selected, videoError])

  useEffect(() => {
    let cancelled = false
    readMuseumVideos().then((items) => {
      if (!cancelled) {
        setVideos(items.filter((item) => item.status === '已发布').sort((a, b) => a.hall - b.hall || b.createdAt - a.createdAt))
        setLoading(false)
      }
    }).catch(() => {
      if (!cancelled) {
        setError('暂时无法读取展厅视频，请重试。')
        setLoading(false)
      }
    })
    return () => { cancelled = true }
  }, [reload])

  return <Frame current="explain" title="专题课程" className="explain-page">
    <section className="floor-list glass-card" aria-label="楼层与展厅导航"><span>课程导览</span><h3>探索楼层</h3>{MUSEUM_FLOORS.map((name, index) => {
      const floor = index + 1
      const expanded = openFloor === floor
      const exhibits = videos.filter((video) => video.floor === floor)
      return <div className="museum-floor" key={name}>
        <button className={`museum-floor-toggle ${active === floor ? 'active' : ''}`} aria-expanded={expanded} aria-controls={`museum-floor-${floor}`} onClick={() => {
          if (active !== floor) {
            const first = exhibits[0]
            navigation.navigate(first ? { page: 'explain', hallId: first.id } : { page: 'explain', floor })
          } else setExpandedFloor(expanded ? null : floor)
        }}><b>{floor}F</b><span>{name}</span><ChevronRight /></button>
        <div id={`museum-floor-${floor}`} className="museum-floor-halls" hidden={!expanded}>
          {loading ? <p>正在加载展厅…</p> : error ? <p>展厅暂时无法加载</p> : exhibits.length ? exhibits.map((video) => <a className="museum-hall-button" key={video.id} href={video.replayUrl || routeHash({ page: 'explain', hallId: video.id })} target={video.replayUrl ? '_blank' : undefined} rel={video.replayUrl ? 'noopener noreferrer' : undefined} aria-current={selected?.id === video.id ? 'page' : undefined} onClick={(event) => {
            if (video.replayUrl) return
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            navigation.navigate({ page: 'explain', hallId: video.id })
          }}><span>{video.hall} 号展厅</span><small>{video.theme}</small></a>) : <p>暂无已发布展厅</p>}
        </div>
      </div>
    })}</section>
    <section className="museum-gallery glass-card" aria-label="展厅视频">
      <header><span>{hallId && !selected ? '课程导览' : `${active}F · ${MUSEUM_FLOORS[active - 1]}`}</span><h2>课程专题</h2></header>
      {loading ? <p role="status">正在加载展厅视频…</p> : error ? <div role="alert"><p>{error}</p><button onClick={() => { setError(''); setLoading(true); setReload((value) => value + 1) }}>重新加载</button></div> : selected?.replayUrl ? <div className="museum-empty"><Building2 /><h3>将在原回放平台播放</h3><p>此专题已配置原回放链接，点击下方入口将在新窗口打开。</p><a className="primary" href={selected.replayUrl} target="_blank" rel="noopener noreferrer"><ExternalLink />打开原回放</a></div> : selected ? <>
        <div className="museum-player"><video key={selected.id} ref={videoRef} src={selected.videoUrl} playsInline preload="auto" aria-label={`${selected.hall}号展厅：${selected.theme}`} onLoadedMetadata={(event) => {
          const video = event.currentTarget
          if (Number.isFinite(video.duration) && video.duration > 0.01) video.currentTime = 0.01
          video.pause()
        }} onLoadedData={() => setFailedVideoId(null)} onError={() => setFailedVideoId(selected.id)}>您的浏览器不支持视频播放。</video><VideoControls videoRef={videoRef} onFullscreen={toggleFullscreen} /></div>
        {videoError && <p role="alert">视频暂时无法播放，请联系管理员检查视频格式或重新上传。</p>}
        <h3>{selected.hall} 号展厅 · {selected.theme}</h3>
      </> : hallId ? <div className="museum-empty" role="status"><Building2 /><h3>展厅不存在或已下架</h3><p>请在课程导览中选择其他已发布展厅。</p><button className="primary" type="button" onClick={() => navigation.navigate({ page: 'explain' })}>返回课程导览</button></div> : <div className="museum-empty"><Building2 /><h3>本楼层暂无展厅视频</h3><p>新的展厅内容发布后将在这里展示。</p></div>}
    </section>
  </Frame>
}

function LibraryPage() {
  return <Frame current="qa" title="法规图书馆" className="library-page"><LibraryChat /></Frame>
}

function QuestPage({ session }: { session: Session }) {
  return <Frame current="quest" title="知识闯关" className="quest-page"><QuestExperience session={session} /></Frame>
}

function AnalyticsPage({ session }: { session: Session }) {
  const navigate = useContext(NavigationContext)
  return <Frame current="analytics" title="学习记录" className="analytics-page"><AnalyticsPanel session={session} onGrowth={() => navigate('growth')} /></Frame>
}

function GrowthPage({ session }: { session: Session }) {
  return <Frame current="growth" title="学习勋章" className="growth-page"><GrowthPanel session={session} /></Frame>
}

function LearningApp({ session, logout }: { session: Session; logout: () => Promise<void> }) {
  const queue = useLearningQueue()
  const [assistantVisible, setAssistantVisible] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    void Promise.allSettled([
      preloadQuests(session),
      preloadRecords(session, controller.signal),
      preloadBadges(session, controller.signal),
    ])
    return () => controller.abort()
  }, [session])
  const signOut = async () => {
    queue.stop()
    try { await logout() }
    catch (error) { queue.start(); throw error }
  }
  return <AccountContext.Provider value={{ session, logout: signOut }}><AssistantVisibilityContext.Provider value={{ visible: assistantVisible, toggle: () => setAssistantVisible(value => !value) }}><main className="app-shell" data-user-role={session.role}><NavigationStack overlay={route => assistantVisible && route.page !== 'admin' && !route.bookId ? <DraggableAssistant page={route.page} /> : null}>{route => <LearningView route={route} session={session} />}</NavigationStack></main></AssistantVisibilityContext.Provider></AccountContext.Provider>
}

function LearningView({ route, session }: { route: AppRoute; session: Session }) {
  const navigation = useNavigationStack()
  const canManage = session.role === 'training_admin' || session.role === 'system_admin'
  const navigate: Navigate = (page) => {
    if (page === 'admin' && !canManage) return
    navigation.navigate({ page })
  }
  const openReplay = (replay: LearningSession) => navigation.navigate({ page: 'player', replay })
  const lesson = route.replay ?? { id: 'course-replay', kind: 'replay' as const, time: '', title: '课程回放', instructor: '课程讲师', detail: '' }
  const content: Record<PageKey, React.ReactNode> = { home: <HomePage />, live: <LivePage onOpenReplay={openReplay} joinEventId={route.liveId} />, player: <PlayerPage lesson={lesson} />, explain: <ExplainPage hallId={route.hallId} floor={route.floor} />, qa: route.bookId ? <LibraryBookPage key={route.bookId} bookId={route.bookId} /> : <LibraryPage />, quest: <QuestPage session={session} />, analytics: <AnalyticsPage session={session} />, growth: <GrowthPage session={session} />, admin: canManage ? <Suspense fallback={<div className="admin-loading" role="status">正在加载后台…</div>}><AdminPage onExit={navigation.backToPlatform} canManagePeople={session.role === 'system_admin'} /></Suspense> : <HomePage /> }
  return <NavigationContext.Provider value={navigate}>{content[route.page]}</NavigationContext.Provider>
}

function App() { return <AuthGate>{(session, logout) => <LearningProvider key={session.id} userId={session.id}><LearningApp session={session} logout={logout} /></LearningProvider>}</AuthGate> }

export default App
