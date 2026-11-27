import { useEffect, useRef, useState } from 'react'
import { CircleUserRound, LogOut, Settings } from 'lucide-react'
import type { Session } from '../features/auth/AuthGate'

export default function AccountMenu({ session, onAdmin, onLogout }: {
  session: Session
  onAdmin: () => void
  onLogout: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const canManage = session.role === 'training_admin' || session.role === 'system_admin'

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        root.current?.querySelector<HTMLButtonElement>('.profile')?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return <div className="account-menu" ref={root}>
    <button type="button" className="profile" aria-label={`打开${session.display_name}的账户菜单`}
      aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(value => !value)}>
      {session.avatar_url
        ? <img src={session.avatar_url} alt="" referrerPolicy="no-referrer" />
        : <CircleUserRound aria-hidden="true" />}
    </button>
    {open && <div className="account-menu__panel" role="menu" aria-label="账户菜单">
      <div className="account-menu__identity"><strong>{session.display_name}</strong><small>{canManage ? '管理员' : '学习用户'}</small></div>
      {canManage && <button type="button" role="menuitem" onClick={() => { setOpen(false); onAdmin() }}><Settings size={17} />管理员后台</button>}
      <button type="button" role="menuitem" onClick={() => { setOpen(false); void onLogout() }}><LogOut size={17} />退出登录</button>
    </div>}
  </div>
}
