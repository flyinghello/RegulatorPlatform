import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import './admin-edit.css'

export function AdminEditDialog({ title, onClose, busy = false, wide = false, className = '', children }: { title: string; onClose: () => void; busy?: boolean; wide?: boolean; className?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className={`admin-edit-dialog${wide ? ' admin-edit-dialog--wide' : ''}${className ? ` ${className}` : ''}`} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="admin-edit-dialog__header"><h2 id={titleId}>{title}</h2><button type="button" className="admin-edit-dialog__close" disabled={busy} aria-label="关闭编辑窗口" onClick={onClose}><X aria-hidden="true" /></button></header>
    <div className="admin-edit-dialog__body">{children}</div>
  </dialog>
}
