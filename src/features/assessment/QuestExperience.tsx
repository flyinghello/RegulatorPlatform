import { AlertCircle, CheckCircle2, ChevronRight, CircleHelp, Flag, LockKeyhole, MapPin, RotateCcw, Send, Sparkles, Trophy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useStackPanel } from '../../navigation/NavigationStack'

type Option = { id: string; text: string }
type Question = { id: string; stem: string; type: 'single' | 'multiple' | 'boolean'; options: Option[]; hintLevel?: number; hintsRemaining?: number }
type Quest = { id: string; title: string; description?: string; status: 'locked' | 'available' | 'passed'; prerequisiteTitle?: string; questionCount?: number; passingScore?: number; latestAttempt?: { score?: number; passed?: boolean; submittedAt?: string } }
type Attempt = { id: string; questId: string; questions: Question[] }
type Submission = { score?: number; passed?: boolean; resultLabel?: string; questions?: Array<{ questionId: string; correct?: boolean; answer?: string | string[]; explanation?: string; sources?: Array<{ title: string; locator?: string }> }> }

const API = '/api/v1'

function messageOf(response: Response, fallback: string) {
  return response.json().then((body: { message?: string; error?: { message?: string } }) => body.message || body.error?.message || fallback).catch(() => fallback)
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, { credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, ...init })
  if (!response.ok) throw new Error(await messageOf(response, '服务暂时不可用，请稍后重试。'))
  return response.json() as Promise<T>
}

function normalizeQuests(data: Quest[] | { quests?: Quest[] }) { return Array.isArray(data) ? data : data.quests ?? [] }
function normalizeAttempt(data: Attempt | { attempt: Attempt }) { return 'attempt' in data ? data.attempt : data }
function normalizeSubmission(data: Submission | { result: Submission }) { return 'result' in data ? data.result : data }

function questMeta(quest: Quest) {
  const details = [quest.questionCount ? `${quest.questionCount} 题` : '题目数量开始后确认']
  if (quest.passingScore) details.push(`${quest.passingScore} 分通关`)
  return details.join(' · ')
}

const questSnapshots = new WeakMap<object, Quest[]>()

export async function preloadQuests(session: object) {
  const quests = normalizeQuests(await request<Quest[] | { quests?: Quest[] }>('/quests'))
  questSnapshots.set(session, quests)
  return quests
}

export default function QuestExperience({ session }: { session: object }) {
  const [quests, setQuests] = useState(() => questSnapshots.get(session) ?? [])
  const [loading, setLoading] = useState(() => !questSnapshots.has(session))
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useStackPanel<Attempt | null>('quest-attempt', null)
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  const [savingQuestion, setSavingQuestion] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submission, setSubmission] = useState<Submission | null>(null)

  const load = async (showLoading = true) => {
    if (showLoading) { setLoading(!questSnapshots.has(session)); setError('') }
    try { setQuests(await preloadQuests(session)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '关卡无法加载。') }
    finally { if (showLoading) setLoading(false) }
  }
  useEffect(() => { const timer = window.setTimeout(() => { void load() }, 0); return () => window.clearTimeout(timer) }, [])
  useEffect(() => {
    if (attempt) return
    const refresh = () => { if (document.visibilityState === 'visible') void load(false) }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    const interval = window.setInterval(refresh, 30_000)
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); window.clearInterval(interval) }
  }, [attempt])
  const questionResult = (questionId: string) => submission?.questions?.find((item) => item.questionId === questionId)

  async function begin(quest: Quest) {
    if (quest.status === 'locked') return
    setError(''); setSubmission(null); setAnswers({})
    try { setAttempt(normalizeAttempt(await request<Attempt | { attempt: Attempt }>(`/quests/${encodeURIComponent(quest.id)}/attempts`, { method: 'POST', body: '{}' }))) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '无法开始本关。') }
  }

  async function choose(question: Question, optionId: string) {
    if (!attempt || submission || savingQuestion) return
    const previous = answers[question.id] ?? []
    const next = question.type === 'multiple' ? (previous.includes(optionId) ? previous.filter((id) => id !== optionId) : [...previous, optionId]) : [optionId]
    setAnswers((value) => ({ ...value, [question.id]: next })); setSavingQuestion(question.id); setError('')
    try { await request(`/attempts/${encodeURIComponent(attempt.id)}/responses/${encodeURIComponent(question.id)}`, { method: 'PUT', body: JSON.stringify({ answer: next }) }) }
    catch (cause) { setAnswers((value) => ({ ...value, [question.id]: previous })); setError(cause instanceof Error ? cause.message : '作答未保存，请重试。') }
    finally { setSavingQuestion(null) }
  }

  async function submit() {
    if (!attempt || submitting || Object.keys(answers).length !== attempt.questions.length) return
    setSubmitting(true); setError('')
    try { setSubmission(normalizeSubmission(await request<Submission | { result: Submission }>(`/attempts/${encodeURIComponent(attempt.id)}/submit`, { method: 'POST', body: '{}' }))); void load() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '提交失败，请重试。') }
    finally { setSubmitting(false) }
  }

  if (loading) return <section className="quest-board glass-card quest-state" role="status">正在加载已发布关卡…</section>
  if (error && !quests.length) return <section className="quest-board glass-card quest-state" role="alert"><AlertCircle /><h2>关卡暂时无法加载</h2><p>{error}</p><button onClick={() => void load()}><RotateCcw />重新加载</button></section>
  if (!quests.length) return <section className="quest-board glass-card quest-state"><Trophy /><h2>暂无可参与的闯关</h2><p>管理员发布并配置解锁条件后，关卡会在这里出现。</p></section>

  const passedCount = quests.filter((item) => item.status === 'passed').length
  const activeQuest = quests.find((item) => item.status === 'available')

  return <section className="quest-board glass-card">
    <div className="quest-heading"><div><span>REGULATION ADVENTURE</span><h2>{attempt ? '完成本次闯关' : '法规闯关路线'}</h2></div><div className="quest-heading-actions">{!attempt && <button onClick={() => void load()}><RotateCcw />刷新关卡</button>}<strong>已通过 {passedCount} / {quests.length} 关</strong></div></div>
    {error && <p className="quest-inline-error" role="alert"><AlertCircle />{error}<button onClick={() => setError('')}>关闭</button></p>}
    {!attempt ? <>
      <div className="quest-progress" role="progressbar" aria-label="法规闯关进度" aria-valuemin={0} aria-valuemax={quests.length} aria-valuenow={passedCount}>
        <div><span>探索进度</span><strong>{Math.round((passedCount / quests.length) * 100)}%</strong></div><i style={{ width: `${(passedCount / quests.length) * 100}%` }} />
      </div>
      <div className="adventure-banner">
        <span className="adventure-emblem"><MapPin /></span><div><small>{activeQuest ? `下一关：第 ${quests.indexOf(activeQuest) + 1} 关` : passedCount === quests.length ? '全部路线已点亮' : '等待解锁'}</small><strong>{activeQuest?.title || (passedCount === quests.length ? '你已完成全部法规挑战' : '请先完成前置关卡') }</strong></div><Sparkles />
      </div>
      <div className="quest-route" aria-label="法规闯关路线">
        {quests.map((quest, index) => {
          const isLocked = quest.status === 'locked'
          const isActive = quest.status === 'available'
          const description = quest.description || (isLocked ? `完成「${quest.prerequisiteTitle || '前置关卡'}」后解锁。` : quest.status === 'passed' ? '已成功通关，可随时复习。' : '法规知识已就绪，开始本关挑战。')
          return <article key={quest.id} className={`route-stop ${quest.status} ${index % 2 ? 'route-stop-right' : 'route-stop-left'}`}>
            <div className="route-rail" aria-hidden="true"><span>{quest.status === 'passed' ? <CheckCircle2 /> : isLocked ? <LockKeyhole /> : <Flag />}</span></div>
            <button className="quest-route-card" disabled={isLocked} aria-current={isActive ? 'step' : undefined} onClick={() => void begin(quest)}>
              <span className="route-number">{String(index + 1).padStart(2, '0')}</span><div className="route-copy"><small>{isLocked ? '等待解锁' : quest.status === 'passed' ? '已通关' : '当前挑战'}</small><h3>{quest.title}</h3><p>{description}</p><em>{questMeta(quest)}</em>{typeof quest.latestAttempt?.score === 'number' && <b>最近得分 {quest.latestAttempt.score}</b>}</div><span className="route-action">{isLocked ? '锁定' : quest.status === 'passed' ? '再闯一次' : '进入关卡'} {!isLocked && <ChevronRight />}</span>
            </button>
          </article>
        })}
      </div>
    </> : <div className="attempt-panel">
      <p className="attempt-status"><CircleHelp />逐题作答会保存草稿；整次提交前不会显示正确答案、解析或得分。</p>
      {attempt.questions.map((question, index) => { const result = questionResult(question.id); const selected = answers[question.id] ?? []; return <article className="quest-question" key={question.id}><span>第 {index + 1} 题 · {question.type === 'multiple' ? '多选题' : question.type === 'boolean' ? '判断题' : '单选题'}{savingQuestion === question.id ? ' · 正在保存' : selected.length ? ' · 已保存草稿' : ''}</span><h3>{question.stem}</h3><div className="quest-options">{question.options.map((option) => <label key={option.id} className={selected.includes(option.id) ? 'selected' : ''}><input type={question.type === 'multiple' ? 'checkbox' : 'radio'} name={question.id} checked={selected.includes(option.id)} disabled={Boolean(submission) || savingQuestion === question.id} onChange={() => void choose(question, option.id)} />{option.text}</label>)}</div>{submission && <div className={`quest-feedback ${result?.correct ? 'correct' : 'incorrect'}`}><strong>{result?.correct ? '回答正确' : '本题需要复习'}</strong>{result?.answer && <p>参考答案：{Array.isArray(result.answer) ? result.answer.join('、') : result.answer}</p>}{result?.explanation && <p>{result.explanation}</p>}{result?.sources?.map((source) => <small key={`${source.title}-${source.locator}`}>依据：{source.title}{source.locator ? ` · ${source.locator}` : ''}</small>)}</div>}</article> })}
      {submission ? <div className="attempt-result"><Trophy /><div><h3>{submission.resultLabel || (submission.passed ? '恭喜通过本关' : '本次未达到通过条件')}</h3>{typeof submission.score === 'number' && <p>本次服务端判定得分：{submission.score}</p>}<p>成绩与解析以本次正式提交结果为准。</p></div><button onClick={() => { setAttempt(null) }}>返回线路</button></div> : <div className="attempt-actions"><span>{Object.keys(answers).length} / {attempt.questions.length} 题已作答</span><button onClick={() => { setAttempt(null) }}>稍后继续</button><button className="quest-primary" disabled={Object.keys(answers).length !== attempt.questions.length || submitting || Boolean(savingQuestion)} onClick={() => void submit()}><Send />{submitting ? '正在提交…' : '提交本次闯关'}</button></div>}
    </div>}
  </section>
}
