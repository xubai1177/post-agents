import type { CanvasPlaybackSchedule } from './canvas-timeline'
export interface CanvasCaption { text: string; start: number; duration: number }
export interface CanvasPlaybackMedia {
  silentPanels?: string[]
  schedule: Extract<CanvasPlaybackSchedule, { ok: true }>
  media: { panelId: string; audio: string; captions: CanvasCaption[] }[]
}
/** Ignore zero-duration pages; at the end display the final non-empty page. */
export function playbackPage(schedule: CanvasPlaybackMedia['schedule'], time: number) {
  return schedule.panels.find(panel => time >= panel.start && time < panel.end) ?? [...schedule.panels].reverse().find(panel => panel.end > panel.start)
}
/** Frames after drawing has ended are identical until a caption or visibility changes. */
export function staticCanvasFrameKey(data: import('./canvas-project').CanvasProjectData, playback: CanvasPlaybackMedia, at: number, subtitles: boolean): string | null {
  const entry = playbackPage(playback.schedule, at)
  if (!entry || at < entry.drawingEnd) return null
  const panel = data.panels.find(item => item.id === entry.panelId)
  if (!panel) return null
  const local = Math.max(0, at - entry.start)
  const visible = panel.items.filter(item => !item.hidden && (item.hideAt === undefined || local < item.hideAt)).map(item => item.id)
  const caption = subtitles ? playback.media.find(item => item.panelId === panel.id)?.captions.find(item => local >= item.start && local < item.start + item.duration)?.text ?? '' : ''
  return JSON.stringify([panel.id, visible, caption])
}
