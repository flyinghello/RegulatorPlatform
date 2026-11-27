import { useEffect, useState } from 'react'
import { formatDate } from '../lib/date-ui'
import { Clock3, LogIn, PlayCircle, RotateCw, Target, ListChecks } from 'lucide-react'
import './admin-overview.css'

type Overview = {
  days: 7 | 30
  range_start: number
  range_end: number
  login_users: number
  video_viewers: number
  answer_count: number
  accuracy_pct: number | null
  study_ms: number
  daily: Array<{ date: string; study_ms: number }>
}

const number = (value: number) => new Intl.NumberFormat('zh-CN').format(value)
function duration(ms: number) {
  if (ms <= 0) return '0 分钟'
  if (ms < 60_000) return '不足 1 分钟'
  if (ms < 3_600_000) return `${number(Math.round(ms / 60_000))} 分钟`
  const hours = ms / 3_600_000
  return hours >= 10 ? `${number(Math.round(hours))} 小时` : `${hours.toFixed(1)} 小时`
}

export default function AdminOverview() {
  const [days, setDays] = useState<7 | 30>(7)
  const [refresh, setRefresh] = useState(0)
  const [data, setData] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const load = async () => {
      try {
        const response = await fetch(`/api/v1/admin/overview?days=${days}`, { credentials: 'include', signal: controller.signal })
        if (!response.ok) throw new Error(response.status === 403 ? '你没有查看工作概览的权限。' : '数据加载失败，请检查网络后重试。')
        const result = await response.json() as Overview
        if (active) { setData(result); setError('') }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : '数据加载失败，请重试。')
      } finally { if (active) setLoading(false) }
    }
    void load()
    return () => { active = false; controller.abort() }
  }, [days, refresh])

  const changeDays = (next: 7 | 30) => { if (next === days) return; setData(null); setLoading(true); setError(''); setDays(next) }
  const retry = () => { setLoading(true); setError(''); setRefresh((value) => value + 1) }
  const peak = Math.max(1, ...(data?.daily.map((item) => item.study_ms) ?? []))
  const cards = data ? [
    { label: '登录人数', value: number(data.login_users), unit: '人', note: '期间登录的去重账号', icon: LogIn },
    { label: '视频观看人数', value: number(data.video_viewers), unit: '人', note: '有播放记录的去重账号', icon: PlayCircle },
    { label: '答题次数', value: number(data.answer_count), unit: '次', note: '闯关题目与视频题点', icon: ListChecks },
    { label: '答题正确率', value: data.accuracy_pct === null ? '—' : data.accuracy_pct.toFixed(1), unit: data.accuracy_pct === null ? '' : '%', note: '按提交时成绩和题点结果', icon: Target },
    { label: '累计学习时长', value: duration(data.study_ms), unit: '', note: '已同步的视频播放时长', icon: Clock3 },
  ] : []

  return <section className="admin-overview" aria-labelledby="admin-overview-title">
    <header className="admin-overview__header">
      <div><span className="admin-overview__eyebrow">平台使用数据</span><h2 id="admin-overview-title">工作概览</h2><p>了解前台登录、观看与答题情况</p></div>
      <div className="admin-overview__period ui-tabs" role="group" aria-label="统计时间范围">
        <button type="button" className={`ui-tab${days === 7 ? ' is-active' : ''}`} aria-pressed={days === 7} onClick={() => changeDays(7)}>近 7 天</button>
        <button type="button" className={`ui-tab${days === 30 ? ' is-active' : ''}`} aria-pressed={days === 30} onClick={() => changeDays(30)}>近 30 天</button>
      </div>
    </header>
    {error && <div className="admin-overview__error" role="alert">{error}<button type="button" onClick={retry}><RotateCw aria-hidden="true" />重试</button></div>}
    {loading ? <div className="admin-panel admin-empty" role="status"><strong>正在汇总使用数据…</strong></div> : data && <>
      <div className="admin-overview__cards">{cards.map(({ label, value, unit, note, icon: Icon }) => <article className="admin-overview__card" key={label}>
        <div className="admin-overview__card-top"><span>{label}</span><Icon aria-hidden="true" /></div>
        <strong>{value}<small>{unit}</small></strong><p>{note}</p>
      </article>)}</div>
      <section className="admin-overview__chart" aria-labelledby="study-trend-title">
        <div className="admin-overview__chart-head"><div><h3 id="study-trend-title">每日学习时长</h3><p>按中国标准时间统计已同步的视频播放记录</p></div><span>小时 / 天</span></div>
        {data.daily.some((item) => item.study_ms > 0) ? <div className="admin-overview__chart-scroll"><div className="admin-overview__bars" style={{ gridTemplateColumns: `repeat(${data.daily.length}, minmax(22px, 1fr))` }}>
          {data.daily.map((item, index) => <div className="admin-overview__day" key={item.date} title={`${item.date} · ${duration(item.study_ms)}`}>
            <div className="admin-overview__bar-track"><span style={{ height: item.study_ms ? `${Math.max(3, item.study_ms / peak * 100)}%` : '0%' }} /></div>
            <small>{data.days === 7 || index % 5 === 0 || index === data.daily.length - 1 ? item.date.slice(5) : ''}</small>
          </div>)}
        </div></div> : <div className="admin-overview__chart-empty">统计期内暂无已同步的学习时长记录</div>}
      </section>
      <p className="admin-overview__footnote">统计区间：<time className="ui-date" dateTime={formatDate(new Date(data.range_start * 1000))}>{formatDate(new Date(data.range_start * 1000))}</time> 至 <time className="ui-date" dateTime={formatDate(new Date(data.range_end * 1000))}>{formatDate(new Date(data.range_end * 1000))}</time>。飞书直播实际观看数据不由本平台记录，未计入观看人数。闯关正确率使用提交时保存的成绩，因此可能有小幅取整差异。</p>
    </>}
  </section>
}
