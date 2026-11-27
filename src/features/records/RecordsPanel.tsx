import type { ECharts, EChartsOption } from 'echarts'
import { AlertCircle, BookOpen, CheckCircle2, ChevronRight, Clock3, Flag, RefreshCw, Trophy } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLearningQueue, usePendingLearningCount } from '../LearningProvider'

type Progress = {
  course_id: string
  resume_at_ms?: number
  watched_ms?: number
}

type CourseRecord = Progress & {
  title?: string
  version?: number | string | null
  coverage?: number | null
  status?: string
  last_learned_at?: string | number
}

type Attempt = {
  quest_id: string
  quest_title?: string
  score?: number
  passed?: boolean
  submitted_at?: string | number
}

type RecordsResponse = {
  courses?: CourseRecord[]
  checkpointResults?: { status?: string }[]
  attempts?: Attempt[]
  pendingSyncCount?: number
}

type RecordsData = {
  courses: CourseRecord[]
  attempts: Attempt[]
  checkpointResults: { status?: string }[]
  pendingSyncCount: number
}

type WeeklyCourse = {
  courseId: string
  title?: string
  watchedMs?: number
}

type WeeklyQuest = {
  questId: string
  title?: string
  attemptCount?: number
  passedCount?: number
}

type WeeklyLearning = {
  courses?: WeeklyCourse[]
  quests?: WeeklyQuest[]
}

const dashboardChartColors = {
  ink: '#153A5B',
  muted: '#5A7188',
  line: '#D7E5F2',
  primary: '#2563EB',
  warning: '#E99B32',
}

function readMessage(response: Response) {
  return response.json().then((body: { message?: string; detail?: string }) => body.message || body.detail || '学习记录暂时无法加载。').catch(() => '学习记录暂时无法加载。')
}

async function request<T>(path: string, signal?: AbortSignal, method = 'GET'): Promise<T> {
  const response = await fetch(`/api/v1${path}`, { credentials: 'include', cache: 'no-store', signal, method })
  if (!response.ok) throw new Error(await readMessage(response))
  return response.json() as Promise<T>
}

function normalize(data: RecordsResponse): RecordsData {
  return { courses: data.courses ?? [], attempts: data.attempts ?? [], checkpointResults: data.checkpointResults ?? [], pendingSyncCount: 0 }
}

function formatDuration(milliseconds?: number) {
  const seconds = Math.floor(Math.max(0, milliseconds ?? 0) / 1000)
  if (seconds < 60) return `${seconds} 秒`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return hours ? `${hours} 小时${minutes ? ` ${minutes} 分` : ''}` : `${minutes} 分${seconds % 60 ? ` ${seconds % 60} 秒` : ''}`
}

function formatChartDuration(milliseconds: number, maximumMilliseconds: number) {
  const value = Math.max(0, Number(milliseconds) || 0)
  if (maximumMilliseconds < 60_000) return `${Math.round(value / 1_000)}秒`
  if (maximumMilliseconds < 10 * 60_000) return `${(value / 60_000).toFixed(1)}分`
  if (maximumMilliseconds < 60 * 60_000) return `${Math.round(value / 60_000)}分`
  return `${(value / 3_600_000).toFixed(1)}时`
}

function formatDate(value?: string | number) {
  if (!value) return '尚无最近学习时间'
  const date = new Date(typeof value === 'number' ? value * 1000 : value)
  return Number.isNaN(date.valueOf()) ? '时间记录不可用' : new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

function statusText(status?: string) {
  if (status === 'completed') return '已完成'
  if (status === 'in_progress') return '学习中'
  if (status) return status
  return '已保存'
}

function coverageText(value?: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const percent = value <= 1 ? value * 100 : value
  return `覆盖 ${Math.max(0, Math.min(100, percent)).toFixed(percent % 1 ? 1 : 0)}%`
}

function EChart({ option, label }: { option: EChartsOption; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ref.current) return
    let disposed = false
    let chart: ECharts | undefined
    let observer: ResizeObserver | undefined
    void import('echarts').then((echarts) => {
      if (disposed || !ref.current) return
      chart = echarts.init(ref.current)
      chart.setOption(option)
      observer = new ResizeObserver(() => chart?.resize())
      observer.observe(ref.current)
    })
    return () => { disposed = true; observer?.disconnect(); chart?.dispose() }
  }, [option])
  return <div ref={ref} className="learning-chart" role="img" aria-label={label} />
}

function StateNotice({ loading, error, onRetry }: { loading: boolean; error: string; onRetry: () => void }) {
  if (loading) return <section className="records-state glass-card" role="status"><RefreshCw className="records-spin" /><h2>正在读取你的学习记录…</h2><p>仅展示服务端已确认的本人学习数据。</p></section>
  if (error) return <section className="records-state glass-card" role="alert"><AlertCircle /><h2>学习记录暂时无法加载</h2><p>{error}</p><button onClick={onRetry}><RefreshCw />重新加载</button></section>
  return null
}

const recordsSnapshots = new WeakMap<object, { data: RecordsData; weekly: WeeklyLearning | null }>()
const badgeSnapshots = new WeakMap<object, BadgeProgress>()

export async function preloadRecords(session: object, signal?: AbortSignal) {
  const [records, weekly] = await Promise.all([
    request<RecordsResponse>('/me/records', signal),
    request<WeeklyLearning>('/me/weekly-learning', signal).catch(() => null),
  ])
  const snapshot = { data: normalize(records), weekly }
  if (!signal?.aborted) recordsSnapshots.set(session, snapshot)
  return snapshot
}

export async function preloadBadges(session: object, signal?: AbortSignal) {
  const progress = await request<BadgeProgress>('/me/badge-progress', signal)
  if (!signal?.aborted) badgeSnapshots.set(session, progress)
  return progress
}

export function AnalyticsPanel({ onGrowth, session }: { onGrowth: () => void; session: object }) {
  const queue = useLearningQueue()
  const pendingCount = usePendingLearningCount()
  const [data, setData] = useState(() => recordsSnapshots.get(session)?.data ?? null)
  const [weekly, setWeekly] = useState(() => recordsSnapshots.get(session)?.weekly ?? null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const currentRequest = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    currentRequest.current?.abort()
    const controller = new AbortController()
    currentRequest.current = controller
    setLoading(true); setError('')
    try {
      // The records endpoint is the sole progress snapshot. Flush persisted
      // events first; failed events remain queued and never inflate totals.
      await queue.flush()
      if (controller.signal.aborted) return
      const snapshot = await preloadRecords(session, controller.signal)
      if (controller.signal.aborted) return
      setData(snapshot.data)
      setWeekly(snapshot.weekly)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '学习记录暂时无法加载。')
    } finally { if (!controller.signal.aborted) setLoading(false) }
  }, [queue, session])
  useEffect(() => {
    let refreshTimer = window.setTimeout(() => void load(), 0)
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => void load(), 150)
    }
    const unsubscribe = queue.subscribe(() => { if (queue.pendingCount() === 0) refresh() })
    const periodicRefresh = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 30_000)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      currentRequest.current?.abort()
      window.clearTimeout(refreshTimer)
      window.clearInterval(periodicRefresh)
      unsubscribe()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load, queue])
  const watchedMs = useMemo(() => data?.courses.reduce((sum, item) => sum + Math.max(0, item.watched_ms ?? 0), 0) ?? 0, [data])
  // Count a course once; the newest recorded, known version determines its
  // completion. Unknown-version history still contributes viewing time.
  const uniqueCourses = useMemo(() => {
    const byId = new Map<string, CourseRecord>()
    for (const course of data?.courses ?? []) {
      const previous = byId.get(course.course_id)
      if (!previous || Number(course.version ?? -1) > Number(previous.version ?? -1)) byId.set(course.course_id, course)
    }
    return [...byId.values()]
  }, [data])
  const inProgress = uniqueCourses.filter(item => item.status !== 'completed').length
  const completed = uniqueCourses.filter(item => item.status === 'completed').length
  const courses = useMemo(() => [...(data?.courses ?? [])].sort((left, right) => {
    const leftTime = typeof left.last_learned_at === 'number' ? left.last_learned_at * 1000 : new Date(left.last_learned_at ?? 0).valueOf()
    const rightTime = typeof right.last_learned_at === 'number' ? right.last_learned_at * 1000 : new Date(right.last_learned_at ?? 0).valueOf()
    return rightTime - leftTime
  }), [data])
  const activeCourse = courses.find(item => uniqueCourses.includes(item) && item.status !== 'completed') ?? courses[0]
  const passedAttempts = data?.attempts.filter((item) => item.passed).length ?? 0
  const scoredAttempts = data?.attempts.filter((item) => typeof item.score === 'number') ?? []
  const averageScore = scoredAttempts.length ? Math.round(scoredAttempts.reduce((sum, item) => sum + (item.score ?? 0), 0) / scoredAttempts.length) : null
  const weeklySnapshot = useMemo(() => weekly ?? { courses: [], quests: [] }, [weekly])
  const allWeeklyCourses = useMemo(() => (weeklySnapshot.courses ?? []).filter((item) => (item.watchedMs ?? 0) > 0), [weeklySnapshot])
  const allWeeklyQuests = useMemo(() => (weeklySnapshot.quests ?? []).filter((item) => (item.attemptCount ?? 0) > 0), [weeklySnapshot])
  const weeklyCourses = useMemo(() => allWeeklyCourses.slice(0, 6), [allWeeklyCourses])
  const weeklyQuests = useMemo(() => allWeeklyQuests.slice(0, 6), [allWeeklyQuests])
  const weeklyCourseMaximumMs = useMemo(() => Math.max(0, ...weeklyCourses.map((item) => item.watchedMs ?? 0)), [weeklyCourses])
  const courseChartOption = useMemo<EChartsOption>(() => ({
    animationDuration: 350,
    grid: { top: 14, right: 12, bottom: 24, left: 96 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, valueFormatter: (value) => formatDuration(Number(value)) },
    xAxis: { type: 'value', axisLabel: { color: dashboardChartColors.muted, fontSize: 10, formatter: (value) => formatChartDuration(Number(value), weeklyCourseMaximumMs) }, splitLine: { lineStyle: { color: dashboardChartColors.line } } },
    yAxis: { type: 'category', inverse: true, data: weeklyCourses.map((item) => item.title || `课程 ${item.courseId}`), axisLabel: { color: dashboardChartColors.ink, fontSize: 11, width: 82, overflow: 'truncate' }, axisTick: { show: false }, axisLine: { show: false } },
    series: [{ type: 'bar', data: weeklyCourses.map((item) => item.watchedMs ?? 0), barWidth: 13, itemStyle: { color: dashboardChartColors.primary, borderRadius: [0, 5, 5, 0] } }],
  }), [weeklyCourseMaximumMs, weeklyCourses])
  const questChartOption = useMemo<EChartsOption>(() => ({
    animationDuration: 350,
    grid: { top: 14, right: 12, bottom: 24, left: 96 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true },
    legend: { right: 0, top: 0, itemWidth: 8, itemHeight: 8, textStyle: { color: dashboardChartColors.muted, fontSize: 10 } },
    xAxis: { type: 'value', minInterval: 1, axisLabel: { color: dashboardChartColors.muted, fontSize: 10 }, splitLine: { lineStyle: { color: dashboardChartColors.line } } },
    yAxis: { type: 'category', inverse: true, data: weeklyQuests.map((item) => item.title || `关卡 ${item.questId}`), axisLabel: { color: dashboardChartColors.ink, fontSize: 11, width: 82, overflow: 'truncate' }, axisTick: { show: false }, axisLine: { show: false } },
    series: [
      { name: '通过', type: 'bar', stack: 'attempts', data: weeklyQuests.map((item) => item.passedCount ?? 0), barWidth: 13, itemStyle: { color: dashboardChartColors.primary, borderRadius: [0, 5, 5, 0] } },
      { name: '未通过', type: 'bar', stack: 'attempts', data: weeklyQuests.map((item) => Math.max(0, (item.attemptCount ?? 0) - (item.passedCount ?? 0))), barWidth: 13, itemStyle: { color: dashboardChartColors.warning, borderRadius: [0, 5, 5, 0] } },
    ],
  }), [weeklyQuests])

  return <>
    <StateNotice loading={loading && !data} error={error} onRetry={() => void load()} />
    {data && <section className="learning-dashboard">
      <header className="dashboard-hero glass-card">
        <div>
          <span>PERSONAL LEARNING DASHBOARD</span>
          <h2>个人学习看板</h2>
          <p>在这里查看课程进度、闯关结果和下一步学习重点。所有数据均以服务端已确认的记录为准。</p>
        </div>
      </header>

      <section className="dashboard-metrics" aria-label="学习概览">
        <article><Clock3 /><span>课程观看时长</span><strong>{formatDuration(watchedMs)}</strong></article>
        <article><BookOpen /><span>已学课程</span><strong>{uniqueCourses.length} 门</strong></article>
        <article><CheckCircle2 /><span>已完成课程</span><strong>{completed} 门</strong></article>
        <article><Trophy /><span>闯关通过</span><strong>{passedAttempts} 次</strong></article>
      </section>

      {pendingCount > 0 && <p className="sync-notice" role="status">有 {pendingCount} 条学习记录等待同步，以下统计仅包含已同步记录。<button type="button" disabled={loading} onClick={() => void load()}>重新同步</button></p>}

      <section className="dashboard-charts" aria-label="本周学习复盘">
        <header><div><span>WEEKLY REVIEW</span><h3>本周学习复盘</h3></div><p>按北京时间本周已确认的学习事件统计</p></header>
        <div>
          <section className="dashboard-chart-card glass-card">
            <header><h4>课程学习时长</h4><span>本周</span></header>
            {weeklyCourses.length ? <><EChart option={courseChartOption} label="本周各课程学习时长柱状图" /><p className="chart-summary">本周共学习 {formatDuration(allWeeklyCourses.reduce((sum, item) => sum + (item.watchedMs ?? 0), 0))}，覆盖 {allWeeklyCourses.length} 门课程。{allWeeklyCourses.length > 6 && '图中展示最近学习的 6 门课程。'}</p></> : <div className="chart-empty">本周暂无已确认的课程学习记录。</div>}
          </section>
          <section className="dashboard-chart-card glass-card">
            <header><h4>闯关结果</h4><span>本周</span></header>
            {weeklyQuests.length ? <><EChart option={questChartOption} label="本周各关卡通过与未通过次数堆叠条形图" /><p className="chart-summary">本周提交 {allWeeklyQuests.reduce((sum, item) => sum + (item.attemptCount ?? 0), 0)} 次闯关，其中通过 {allWeeklyQuests.reduce((sum, item) => sum + (item.passedCount ?? 0), 0)} 次。{allWeeklyQuests.length > 6 && '图中展示最近提交的 6 个关卡。'}</p></> : <div className="chart-empty">本周暂无已确认的闯关提交。</div>}
          </section>
        </div>
      </section>

      <div className="dashboard-grid">
        <section className="dashboard-card dashboard-focus glass-card">
          <header><div><span>CONTINUE LEARNING</span><h3>继续学习</h3></div><strong>{inProgress ? `${inProgress} 门待继续` : '暂无待续学课程'}</strong></header>
          {activeCourse ? <article className="focus-course"><div className="focus-course-icon"><BookOpen /></div><div className="focus-course-copy"><strong>{activeCourse.title || `课程 ${activeCourse.course_id}`}</strong><small>{activeCourse.version ? `版本 ${activeCourse.version} · ` : ''}{statusText(activeCourse.status)} · 最近学习于 {formatDate(activeCourse.last_learned_at)}</small>{typeof activeCourse.coverage === 'number' && <><div className="course-progress-label"><span>课程覆盖率</span><b>{coverageText(activeCourse.coverage).replace('覆盖 ', '')}</b></div><progress value={Math.min(100, Math.max(0, activeCourse.coverage <= 1 ? activeCourse.coverage * 100 : activeCourse.coverage))} max="100" /></>}</div><span className="course-duration">{formatDuration(activeCourse.watched_ms)}</span></article> : <div className="records-empty"><BookOpen /><h3>从一门课程开始</h3><p>完成课程回放后，这里会自动显示你的续学进度。</p></div>}
        </section>

        <aside className="dashboard-card dashboard-insights glass-card">
          <header><div><span>LEARNING SNAPSHOT</span><h3>学习快照</h3></div></header>
          <dl>
            <div><dt><Flag />已提交闯关</dt><dd>{data.attempts.length} 次</dd></div>
            <div><dt><Trophy />平均成绩</dt><dd>{averageScore === null ? '暂无' : `${averageScore} 分`}</dd></div>
            <div><dt><CheckCircle2 />随堂题已作答</dt><dd>{data.checkpointResults.filter(item => item.status === 'answered').length} 题</dd></div>
          </dl>
          <button className="collection-link" onClick={onGrowth}>查看学习勋章<ChevronRight /></button>
        </aside>

        <section className="dashboard-card dashboard-courses glass-card">
          <header><div><span>RECENT COURSES</span><h3>课程进度</h3></div><small>按最近学习时间排序</small></header>
          {courses.length ? <div className="course-list">{courses.map((course) => <article key={`${course.course_id}:${course.version ?? 'legacy'}`}><BookOpen /><div><strong>{course.title || `课程 ${course.course_id}`}</strong><small>{course.version ? `版本 ${course.version} · ` : '历史记录 · '}{statusText(course.status)} · {formatDate(course.last_learned_at)}</small></div><div className="course-list-meta"><b>{coverageText(course.coverage) || '进度待记录'}</b><span>{formatDuration(course.watched_ms)}</span></div></article>)}</div> : <div className="records-empty"><BookOpen /><h3>还没有学习记录</h3><p>从课程回放开始学习后，这里会展示已确认的进度。</p></div>}
        </section>

        <section className="dashboard-card dashboard-attempts glass-card">
          <header><div><span>RECENT CHALLENGES</span><h3>最近闯关</h3></div></header>
          {data.attempts.length ? <div className="attempt-list">{data.attempts.slice(0, 4).map((attempt) => <article key={`${attempt.quest_id}-${attempt.submitted_at ?? ''}`}><Trophy /><div><strong>{attempt.quest_title || `关卡 ${attempt.quest_id}`}</strong><small>{formatDate(attempt.submitted_at)} · {attempt.passed ? '已通过' : '未通过'}</small></div>{typeof attempt.score === 'number' && <b>{attempt.score} 分</b>}</article>)}</div> : <div className="records-empty compact"><Flag /><p>暂无已提交的闯关记录。</p></div>}
        </section>
      </div>
    </section>}</>
}

type BadgeProgress = {
  firstLoginAt: number
  loginDays: number
  learningDays: number
  answerCount: number
  watchedMs: number
  readingMs: number
}

const BADGE_GROUPS = [
  { label: '登录天数', key: 'loginDays' as const, badges: [1, 7, 30, 100].map((threshold) => ({ name: `登录 ${threshold} 天`, threshold, unit: '天' })) },
  { label: '观看时长', key: 'watchedMs' as const, badges: [10, 30, 60, 100].map((minutes) => ({ name: `观看 ${minutes} 分钟`, threshold: minutes * 60 * 1000, unit: '分钟' })) },
  { label: '答题数目', key: 'answerCount' as const, badges: [10, 50, 100, 500].map((threshold) => ({ name: `答题 ${threshold} 题`, threshold, unit: '题' })) },
  { label: '阅读时长', key: 'readingMs' as const, badges: [10, 30, 60, 100].map((minutes) => ({ name: `阅读 ${minutes} 分钟`, threshold: minutes * 60 * 1000, unit: '分钟' })) },
]

const BADGES = BADGE_GROUPS.flatMap((group) => group.badges.map((badge) => ({ ...badge, group: group.label, key: group.key })))

export function GrowthPanel({ session }: { session: object }) {
  const [progress, setProgress] = useState(() => badgeSnapshots.get(session) ?? null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await preloadBadges(session, signal)
      if (!signal?.aborted) setProgress(result)
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : '学习记录暂时无法加载。')
    } finally { if (!signal?.aborted) setLoading(false) }
  }, [session])
  const retry = () => {
    setLoading(true); setError('')
    void load()
  }
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])
  const earnedCount = BADGES.filter((badge) => (progress?.[badge.key] ?? 0) >= badge.threshold).length
  return <>
    <StateNotice loading={loading && !progress} error={error} onRetry={retry} />
    {progress && <section className="badge-wall glass-card" aria-labelledby="badge-wall-title"><header><div><span>LEARNING BADGES</span><h2 id="badge-wall-title">学习勋章墙</h2></div><strong aria-label={`已点亮 ${earnedCount} 枚，共 ${BADGES.length} 枚`}>{earnedCount}<small> / {BADGES.length}</small><em>已点亮</em></strong></header><div className="badge-matrix-scroll"><div className="badge-matrix">{BADGE_GROUPS.map((group, groupIndex) => <div className="badge-category-group" role="list" aria-label={`${group.label}勋章`} key={group.key}>{group.badges.map((badge, levelIndex) => {
      const badgeIndex = (groupIndex * group.badges.length + levelIndex) % 16
      const rawValue = progress[group.key]
      const value = Number.isFinite(rawValue) ? Math.max(0, rawValue) : 0
      const earned = value >= badge.threshold
      const column = badgeIndex % 4
      const row = Math.floor(badgeIndex / 4)
      const durationBadge = group.key === 'watchedMs' || group.key === 'readingMs'
      const progressText = durationBadge ? `${formatDuration(value)} / ${badge.threshold / 60_000} 分钟` : `${value} / ${badge.threshold} ${badge.unit}`
      return <div className={`badge-level-cell ${earned ? 'earned' : 'locked'}`} role="listitem" aria-label={`${group.label}，第 ${levelIndex + 1} 级`} key={badge.threshold}><figure><span className="badge-wall-medal" style={{ backgroundPosition: `${column * 100 / 3}% ${row * 100 / 3}%` }} aria-hidden="true" /><figcaption><strong>{badge.name}</strong><em>当前进度：{progressText}</em></figcaption></figure></div>
    })}</div>)}</div></div></section>}
  </>
}
