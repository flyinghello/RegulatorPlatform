export const MUSEUM_FLOORS = [
  '基础法规入门', '试验设计与实施', '统计分析与报告', '临床研究伦理',
]

export type MuseumVideo = {
  id: string
  floor: number
  hall: number
  theme: string
  status: '草稿' | '已发布'
  createdAt: number
  videoUrl: string
  replayUrl?: string
  filename?: string
}

type ApiMuseumVideo = {
  id: string
  floor?: number
  hall?: number
  theme?: string
  title?: string
  status?: string
  media_url?: string
  video_url?: string
  created_at?: number | string
  filename?: string
  replay_url?: string
}

export function museumVideoFromApi(item: ApiMuseumVideo): MuseumVideo {
  const mediaUrl = item.video_url ?? item.media_url ?? ''
  const createdAt = typeof item.created_at === 'number' ? item.created_at * 1000 : Date.parse(item.created_at ?? '') || 0
  return {
    id: item.id,
    floor: Number(item.floor ?? 0),
    hall: Number(item.hall ?? 0),
    theme: item.theme ?? item.title ?? '',
    status: item.status === 'published' || item.status === '已发布' ? '已发布' : '草稿',
    createdAt,
    videoUrl: mediaUrl,
    replayUrl: item.replay_url?.trim() || undefined,
    filename: item.filename ?? mediaUrl.split('/').pop(),
  }
}

export function museumVideoRows(value: unknown): MuseumVideo[] {
  const items = Array.isArray(value) ? value : (value as { items?: unknown[] })?.items ?? []
  return (items as ApiMuseumVideo[]).map(museumVideoFromApi)
}

/** Published museum media is server-owned so every signed-in learner sees the same catalog. */
export async function readMuseumVideos(): Promise<MuseumVideo[]> {
  const response = await fetch('/api/v1/museum-videos', { credentials: 'include' })
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || '无法加载展厅视频')
  return museumVideoRows(await response.json())
}

export function validateMuseumVideo(floor: number, hall: number, theme: string, file: File | null) {
  if (!Number.isInteger(floor) || floor < 1 || floor > MUSEUM_FLOORS.length) return '请选择有效楼层。'
  if (!Number.isSafeInteger(hall) || hall < 1) return '展厅编号必须是正整数。'
  if (!theme.trim() || theme.trim().length > 120) return '请填写展示主题，最多 120 个字。'
  return validateMuseumFile(file)
}

export function validateMuseumFile(file: File | null) {
  if (!file || !file.size) return '请选择非空视频文件。'
  if (!['video/mp4', 'video/webm'].includes(file.type)) return '请选择 MP4 或 WebM 格式的视频。'
  if (file.size > 500 * 1024 * 1024) return '视频不能超过 500 MB，请压缩后重试。'
  return ''
}
