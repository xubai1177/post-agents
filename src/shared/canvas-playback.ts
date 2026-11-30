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
