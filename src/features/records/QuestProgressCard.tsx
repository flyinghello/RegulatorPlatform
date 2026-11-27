import { useEffect, useState } from 'react'
import './quest-progress.css'

type Quest = { id: string; status: 'passed' | 'available' | 'locked' }
type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; quests: Quest[] }

export function QuestProgressCard({ userId, onOpen }: { userId: string; onOpen: () => void }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    let controller: AbortController | undefined
    async function refresh() {
      controller?.abort()
      controller = new AbortController()
      const signal = controller.signal
      setState({ status: 'loading' })
      try {
        const response = await fetch('/api/v1/quests', { credentials: 'include', cache: 'no-store', signal })
        if (!response.ok) throw new Error(response.status === 401 ? '登录已失效，请重新登录。' : '闯关进度暂时无法加载。')
        const data = await response.json() as { quests: Quest[] }
        if (active && !signal.aborted) setState({ status: 'ready', quests: data.quests })
      } catch (error) {
        if (active && !signal.aborted) setState({ status: 'error', message: error instanceof Error ? error.message : '闯关进度暂时无法加载。' })
      }
    }
    const timer = window.setTimeout(() => { void refresh() }, 0)
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    const interval = window.setInterval(onVisible, 60_000)
    return () => {
      active = false
      controller?.abort()
      window.clearTimeout(timer)
      window.clearInterval(interval)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId, reload])

  const quests = state.status === 'ready' ? state.quests : []
  const passed = quests.filter(quest => quest.status === 'passed').length
  const percent = quests.length ? Math.round(passed / quests.length * 100) : 0
  return <aside className="journey-card quest-progress" aria-label="知识闯关进度" aria-busy={state.status === 'loading'}>
    <button className="quest-progress-link" type="button" onClick={onOpen} aria-label="查看知识闯关进度，进入知识闯关">
      <span className="quest-progress-title">知识闯关</span>
      {state.status === 'loading' && <span role="status">正在同步闯关进度…</span>}
      {state.status === 'error' && <span role="alert">{state.message}</span>}
      {state.status === 'ready' && <>
        <strong>{quests.length ? `已通过 ${passed} / ${quests.length} 关` : '暂无已发布关卡'}</strong>
        {quests.length > 0 && <><progress value={passed} max={quests.length} aria-label="已通过关卡进度" /><span>已完成 {percent}%{passed === quests.length ? ' · 全部通关！' : ` · 剩余 ${quests.length - passed} 关`}</span></>}
      </>}
      <span className="quest-progress-action">进入知识闯关 →</span>
    </button>
    {state.status === 'error' && <button className="quest-progress-retry" type="button" onClick={() => setReload(value => value + 1)}>重新加载进度</button>}
  </aside>
}
