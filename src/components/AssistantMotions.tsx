import { useState } from 'react'
import './assistant-motions.css'

import { motions, type MotionId } from './assistant-motion-data'

export function AssistantMotions({ selected, onApply }: { selected: MotionId[]; onApply: (value: MotionId[]) => boolean }) {
  const [draft, setDraft] = useState(selected)
  const [paused, setPaused] = useState(false)
  const [message, setMessage] = useState('')
  return <section className="motion-picker" aria-labelledby="motion-title">
    <div className="motion-heading"><div><h2 id="motion-title">给学习医生挑动作</h2><p>九种动态预览 · 点击多选，应用后依次播放</p></div><button onClick={() => setPaused(!paused)}>{paused ? '播放预览' : '暂停预览'}</button></div>
    <p className="motion-explanation">沿用当前形象，预览整体位移、旋转和弹性动作。系统开启“减少动态效果”时显示静态预览。</p>
    <div className={`motion-grid ${paused ? 'motions-paused' : ''}`}>
      {motions.map((motion, index) => <button key={motion.id} className={`motion-option ${draft.includes(motion.id) ? 'selected' : ''}`} aria-pressed={draft.includes(motion.id)} onClick={() => { setDraft(current => current.includes(motion.id) ? current.filter(id => id !== motion.id) : [...current, motion.id]); setMessage('') }}>
        <span className="motion-number">{String(index + 1).padStart(2, '0')}</span><span className="motion-check">{draft.includes(motion.id) ? '✓ 已选' : '选择'}</span>
        <span className="motion-stage"><img className={`mascot-motion motion-${motion.id}`} src="/assets/doctor-idle.png" alt="" draggable={false} /></span>
        <strong>{motion.name}</strong><small>{motion.note}</small>
      </button>)}
    </div>
    <div className="motion-footer"><span>已选 {draft.length} / 9{draft.length === 0 ? ' · 应用后精灵保持静止' : ' · 每个动作播放约 6 秒'}</span><button className="motion-apply" onClick={() => setMessage(onApply(draft) ? '已应用，刷新后也会保留你的选择。' : '已在本次页面应用；浏览器无法保存，刷新后会恢复默认。')}>应用所选动作</button></div>
    <p className="motion-status" role="status">{message}</p>
  </section>
}
