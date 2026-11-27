import { useCallback, useEffect, useRef, useState } from 'react'
import { LoginPage } from './LoginPage'

type Session = { id: string; display_name: string; avatar_url: string; role: 'user' | 'training_admin' | 'system_admin' }
type State = 'loading' | 'signed-out' | 'ready' | 'unavailable'
type AuthSnapshot = { session: Session | null; feishuConfigured: boolean }

async function readSession(signal: AbortSignal): Promise<AuthSnapshot> {
  const status = await fetch('/api/v1/auth/status', { credentials: 'include', signal })
  if (!status.ok) throw new Error('无法读取登录状态')
  const auth = await status.json() as { authenticated?: boolean; feishu_configured?: boolean }
  const feishuConfigured = auth.feishu_configured !== false
  if (!auth.authenticated) return { session: null, feishuConfigured }
  const me = await fetch('/api/v1/me', { credentials: 'include', signal })
  if (me.status === 401) return { session: null, feishuConfigured }
  if (!me.ok) throw new Error('无法读取用户信息')
  return { session: await me.json() as Session, feishuConfigured }
}

export function AuthGate({ children }: { children: (session: Session, logout: () => Promise<void>) => React.ReactNode }) {
  const [state, setState] = useState<State>('loading')
  const [session, setSession] = useState<Session | null>(null)
  const [feishuConfigured, setFeishuConfigured] = useState<boolean | null>(null)
  const requestRef = useRef<AbortController | null>(null)
  const loginHref = `/api/v1/auth/feishu/login?return_to=${encodeURIComponent(`/${window.location.hash || '#home'}`)}`
  const refresh = useCallback(() => {
    requestRef.current?.abort()
    const request = new AbortController()
    requestRef.current = request
    setState('loading')
    void readSession(request.signal).then((next) => {
      if (request.signal.aborted) return
      setSession(next.session)
      setFeishuConfigured(next.feishuConfigured)
      setState(next.session ? 'ready' : 'signed-out')
    }).catch(() => {
      if (!request.signal.aborted) setState('unavailable')
    })
  }, [])
  useEffect(() => {
    let active = true
    queueMicrotask(() => { if (active) refresh() })
    return () => {
      active = false
      requestRef.current?.abort()
    }
  }, [refresh])
  const logout = async () => {
    await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' })
    setSession(null)
    setState('signed-out')
  }
  if (state === 'ready' && session) return <>{children(session, logout)}</>
  return <LoginPage state={state === 'ready' ? 'loading' : state} feishuConfigured={feishuConfigured} loginHref={loginHref} onRetry={refresh} />
}

export type { Session }
