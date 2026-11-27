import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MoreHorizontal } from 'lucide-react'
import './admin-edit.css'

export type AdminRowAction = {
  label: string
  onClick: () => void
  danger?: boolean
  disabled?: boolean
  title?: string
}

export function AdminRowActions({ label, actions, disabled = false }: { label: string; actions: AdminRowAction[]; disabled?: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const [position, setPosition] = useState<{ top: number; left: number; target: Element } | null>(null)

  useEffect(() => {
    if (!position) return
    menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !menu.current?.contains(event.target)) setPosition(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setPosition(null); trigger.current?.focus() }
    }
    const closeOnMove = () => setPosition(null)
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('scroll', closeOnMove, true)
    window.addEventListener('resize', closeOnMove)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('scroll', closeOnMove, true)
      window.removeEventListener('resize', closeOnMove)
    }
  }, [position])

  if (!actions.length) return null
  const toggle = () => {
    if (position) { setPosition(null); return }
    const rect = trigger.current?.getBoundingClientRect()
    if (!rect) return
    const menuHeight = actions.length * 42 + 12
    const target = trigger.current?.closest('dialog') ?? document.body
    const targetRect = target instanceof HTMLDialogElement ? target.getBoundingClientRect() : null
    const bottomEdge = Math.min(window.innerHeight - 8, targetRect?.bottom ?? window.innerHeight)
    const topEdge = Math.max(8, targetRect?.top ?? 8)
    setPosition({
      left: Math.max(8, Math.min(rect.right - 176, window.innerWidth - 184)),
      top: rect.bottom + menuHeight + 8 <= bottomEdge ? rect.bottom + 6 : Math.max(topEdge, rect.top - menuHeight - 6),
      target,
    })
  }
  return <>
    <button ref={trigger} type="button" className="admin-row-menu-trigger" aria-label={`${label}的更多操作`} aria-expanded={Boolean(position)} aria-controls={position ? menuId : undefined} disabled={disabled} onClick={toggle}><MoreHorizontal aria-hidden="true" /></button>
    {position && createPortal(<div ref={menu} id={menuId} className="admin-row-menu" role="group" aria-label={`${label}的操作`} style={{ top: position.top, left: position.left }}>
      {actions.map((action) => <button key={action.label} type="button" className={action.danger ? 'admin-row-menu__danger' : undefined} disabled={action.disabled} title={action.title} onClick={() => { setPosition(null); action.onClick() }}>{action.label}</button>)}
    </div>, position.target)}
  </>
}
