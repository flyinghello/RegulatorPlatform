import { useId, useRef, useState } from 'react'
import { CheckCircle2, File as FileIcon, UploadCloud, X } from 'lucide-react'
import './file-upload-card.css'

export type UploadPhase = 'ready' | 'uploading' | 'processing' | 'completed' | 'error'

type Props = {
  title: string
  hint: string
  files: File[]
  accept: string
  multiple?: boolean
  disabled?: boolean
  phase?: UploadPhase
  progress?: number
  onFilesChange: (files: File[]) => void
  onFileRemove: (index: number) => void
}

function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1)
  return `${(bytes / 1024 ** (index + 1)).toFixed(1)} ${units[index]}`
}

const statusLabel: Record<UploadPhase, string> = {
  ready: '待上传', uploading: '上传中', processing: '服务器处理中', completed: '已完成', error: '上传失败',
}

export default function FileUploadCard({ title, hint, files, accept, multiple = false, disabled = false, phase = 'ready', progress = 0, onFilesChange, onFileRemove }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const hintId = useId()
  const total = files.reduce((sum, file) => sum + file.size, 0)

  return <section className="file-upload-card" aria-label={title}>
    <div className="file-upload-card__heading">
      <span className="file-upload-card__icon"><UploadCloud aria-hidden="true" /></span>
      <div><h3>{title}</h3><p id={hintId}>{hint}</p></div>
    </div>
    <div className={`file-upload-card__drop${dragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
      onDragEnter={(event) => { event.preventDefault(); if (!disabled) setDragging(true) }}
      onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true) }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }}
      onDrop={(event) => { event.preventDefault(); setDragging(false); if (!disabled && event.dataTransfer.files.length) onFilesChange(Array.from(event.dataTransfer.files)) }}>
      <UploadCloud aria-hidden="true" />
      <strong>选择文件，或将文件拖放到这里</strong>
      <span>支持点击选择和拖拽上传</span>
      <button type="button" disabled={disabled} onClick={() => input.current?.click()}>选择文件</button>
      <input ref={input} type="file" accept={accept} multiple={multiple} hidden disabled={disabled}
        aria-describedby={hintId} onChange={(event) => { const selected = Array.from(event.target.files ?? []); if (selected.length) onFilesChange(selected); event.target.value = '' }} />
    </div>
    {files.length > 0 && <div className="file-upload-card__queue">
      <p className="file-upload-card__summary">已选择 {files.length} 个文件 · {sizeLabel(total)} <span className={`file-upload-card__state file-upload-card__state--${phase}`}>{statusLabel[phase]}</span></p>
      <ul>{files.map((file, index) => <li key={`${file.name}-${file.size}-${file.lastModified}-${index}`}>
        <span className="file-upload-card__file-icon"><FileIcon aria-hidden="true" /></span>
        <span className="file-upload-card__file-name"><strong title={file.name}>{file.name}</strong><small>{sizeLabel(file.size)}</small></span>
        {phase === 'completed' ? <CheckCircle2 className="file-upload-card__check" aria-label="上传完成" /> :
          <button type="button" disabled={disabled} onClick={() => onFileRemove(index)} aria-label={`移除 ${file.name}`}><X aria-hidden="true" /></button>}
      </li>)}</ul>
      {(phase === 'uploading' || phase === 'processing') && <div className="file-upload-card__progress" role="progressbar" aria-label="文件上传进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, progress))}>
        <span style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
      </div>}
      {(phase === 'uploading' || phase === 'processing') && <p className="file-upload-card__progress-label" role="status">{phase === 'processing' ? '文件已传送，正在等待服务器处理…' : `正在上传 ${progress}%`}</p>}
    </div>}
  </section>
}
