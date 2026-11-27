export const motions = [
  { id: 'breathe', name: '轻呼吸', note: '安静陪伴，轻轻起伏' },
  { id: 'float', name: '轻盈漂浮', note: '缓缓升起，再轻轻落下' },
  { id: 'hop', name: '原地跳跃', note: '蓄力一下，向上跳起' },
  { id: 'sway', name: '左右摇摆', note: '像不倒翁一样晃一晃' },
  { id: 'nod', name: '点头回应', note: '向前轻倾，连点两下' },
  { id: 'walk', name: '左右巡游', note: '小范围来回移动' },
  { id: 'spin', name: '转个圈圈', note: '原地旋转一整圈' },
  { id: 'dance', name: '弹弹舞', note: '左右倾斜，跟着节奏弹' },
  { id: 'celebrate', name: '开心蹦跳', note: '连续跳两下，庆祝完成' },
] as const
export type MotionId = typeof motions[number]['id']
const KEY = 'regulatory-platform:assistant-motions:v1'
export function readMotions(): MotionId[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (Array.isArray(value)) return motions.filter(m => value.includes(m.id)).map(m => m.id)
  } catch { /* Use the default if storage is unavailable. */ }
  return ['breathe']
}
export function saveMotions(value: MotionId[]) {
  try { localStorage.setItem(KEY, JSON.stringify(value)); return true } catch { return false }
}
