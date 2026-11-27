import { createClientId } from '../lib/client-id'

export type LiveEvent = {
  id: string
  title: string
  time: string
  endTime: string
  speaker: string
  description: string
  url: string
  coverUrl?: string
  createdAt?: number
}
export const LIVE_STORAGE_KEY = 'regulatory-platform:live-events:v1'
export function readLiveEvents(): LiveEvent[] {
  const raw = localStorage.getItem(LIVE_STORAGE_KEY)
  if (!raw) return []
  const data: unknown = JSON.parse(raw)
  if (!Array.isArray(data) || !data.every((item) => item && ['id', 'title', 'time', 'speaker', 'description', 'url'].every((key) => typeof item[key] === 'string') && Number.isFinite(Date.parse(item.time)))) throw new Error('Invalid live data')
  return data.map((item) => ({ ...item, endTime: typeof item.endTime === 'string' ? item.endTime : '' }))
}

export function validateLiveEvent(item: LiveEvent): string {
  if (!item.title.trim()) return '请填写直播主题。'
  if (!Number.isFinite(Date.parse(item.time))) return '请填写完整的开始日期和时间。'
  if (!Number.isFinite(Date.parse(item.endTime))) return '请填写完整的结束日期和时间。'
  if (Date.parse(item.endTime) <= Date.parse(item.time)) return '结束时间必须晚于开始时间。'
  if (!item.speaker.trim()) return '请填写主讲人。'
  if (!item.url.trim()) return '请填写直播链接。'
  if (!item.description.trim()) return '请填写简要介绍。'
  return ''
}

export function createLiveId(): string {
  return createClientId()
}
