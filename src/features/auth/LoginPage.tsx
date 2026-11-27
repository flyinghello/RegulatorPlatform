import { LockKeyhole, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import './login-page.css'

type LoginState = 'loading' | 'signed-out' | 'unavailable'

const authErrors: Record<string, string> = {
  authorization_cancelled: '已取消飞书授权，随时可以重新登录。',
  invalid_login_callback: '登录回调无效，请重新尝试。',
  invalid_or_expired_state: '登录请求已过期，请重新尝试。',
  tenant_not_allowed: '当前飞书组织尚未获准访问，请联系管理员。',
  upstream_login_failed: '飞书登录暂时未完成，请稍后重试。',
}

function LoginAction({ href, available, loading }: {
  href: string
  available: boolean
  loading: boolean
}) {
  const [launching, setLaunching] = useState(false)
  const className = 'public-home__login public-home__login--hero'
  const busy = loading || launching
  const content = <><img src="/assets/login/feishu-logo.png" alt="" /><span>{launching ? '正在跳转至飞书…' : loading ? '正在确认登录状态…' : '使用飞书登录'}</span></>
  return available
    ? <button className={className} type="button" disabled={busy} aria-busy={busy} onClick={() => {
      if (busy) return
      setLaunching(true)
      window.location.replace(href)
    }}>{content}</button>
    : <button className={className} type="button" disabled>{content}</button>
}

export function LoginPage({ state, feishuConfigured, loginHref, onRetry }: {
  state: LoginState
  feishuConfigured: boolean | null
  loginHref: string
  onRetry: () => void
}) {
  const authError = new URLSearchParams(window.location.search).get('auth_error')
  const errorMessage = state === 'unavailable'
    ? '暂时无法连接学习服务，请稍后重新检查。'
    : feishuConfigured === false
      ? '飞书登录尚未配置，请联系管理员。'
      : authError ? authErrors[authError] ?? '登录未完成，请重新尝试。' : null
  const loginAvailable = state === 'signed-out' && feishuConfigured !== false

  return <main className="public-home">
    <div className="public-home__scroll">
      <section className="public-home__hero" aria-labelledby="public-home-title">
        <div className="public-home__hero-shell">
          <header className="public-home__hero-top">
            <div className="public-home__brand">
              <span>法规学习平台</span>
            </div>
          </header>

          <div className="public-home__hero-main">
            <div className="public-home__hero-copy">
              <p className="public-home__eyebrow"><span />KIKI法规空间 · 临床法规学习平台</p>
              <h1 id="public-home-title">在学习中理解法规，<br />在探索中积累知识。</h1>
              <p className="public-home__lead">把专业成长融入每一天。</p>
              <p className="public-home__topics">法规阅读 <i /> 课程学习 <i /> 知识探索</p>
            </div>

            <div className="public-home__auth-card">
              <p className="public-home__auth-eyebrow">欢迎回来</p>
              <h2>开启学习之旅</h2>
              <p className="public-home__auth-desc">使用飞书账号，访问法规学习平台。</p>
              <LoginAction href={loginHref} available={loginAvailable} loading={state === 'loading'} />
              <p className="public-home__auth-note"><LockKeyhole aria-hidden="true" />仅限已授权成员使用</p>
              {errorMessage && <div className="public-home__status" role="alert"><span>{errorMessage}</span>{(state === 'unavailable' || feishuConfigured === false) && <button type="button" onClick={onRetry}><RefreshCw aria-hidden="true" />重新检查</button>}</div>}
            </div>
          </div>

        </div>
      </section>
    </div>
  </main>
}
