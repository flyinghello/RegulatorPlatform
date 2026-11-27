import { useEffect, useRef, useState } from 'react'
import { KeyRound, X } from 'lucide-react'

type Configuration = { configured: boolean; updated_at: number | null }

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`/api/v1/library${path}`, { credentials: 'include', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, ...init })
  if (!response.ok) {
    const detail = (await response.json().catch(() => null))?.detail
    throw new Error(response.status === 403 ? '仅系统管理员可以配置 LLM Wiki 密钥。' : detail || '操作失败，请重试。')
  }
  return response.json()
}

export function LlmWikiKeyDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [configuration, setConfiguration] = useState<Configuration | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    void request('/llm-wiki-configuration').then((value: Configuration) => setConfiguration(value)).catch((failure) => setError(failure instanceof Error ? failure.message : '无法读取配置。')).finally(() => setBusy(false))
    return () => element?.close()
  }, [])
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const value = await request('/llm-wiki-configuration', { method: 'PUT', body: JSON.stringify({ api_key: apiKey }) }) as Configuration
      setConfiguration(value); setApiKey(''); setNotice('密钥已加密保存，下次可直接使用。'); onSaved()
    } catch (failure) { setError(failure instanceof Error ? failure.message : '保存失败。') } finally { setBusy(false) }
  }
  return <dialog ref={dialog} className="library-key-dialog" aria-labelledby="llm-wiki-key-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <header><div><p><KeyRound size={15} />LLM Wiki</p><h2 id="llm-wiki-key-title">密钥配置</h2></div><button type="button" onClick={onClose} disabled={busy} aria-label="关闭密钥配置"><X size={18} /></button></header>
    <form onSubmit={save}><label htmlFor="llm-wiki-api-key">LLM Wiki 密钥</label><input id="llm-wiki-api-key" type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={configuration?.configured ? '填写新密钥以轮换' : '粘贴 LLM Wiki 密钥'} required disabled={busy} />
      {configuration?.configured && <p className="library-key-dialog__hint">已配置。填写新密钥并保存可完成轮换。</p>}{error && <p className="library-key-dialog__error" role="alert">{error}</p>}{notice && <p className="library-key-dialog__notice" role="status">{notice}</p>}
      <div><button type="button" onClick={onClose} disabled={busy}>取消</button><button type="submit" disabled={busy}>{busy ? '处理中…' : '保存密钥'}</button></div>
    </form>
  </dialog>
}
