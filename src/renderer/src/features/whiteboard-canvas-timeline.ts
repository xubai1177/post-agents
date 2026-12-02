import { canvasTimeline, type TimedCanvasItem } from '../../../shared/canvas-timeline'

// Keep the editor and project playback on the same drawing schedule.
export { buildCanvasPlaybackSchedule, canvasTimeline, moveCanvasDrawOrder, reorderCanvasDrawOrder, moveCanvasLayer, penTravelProgress } from '../../../shared/canvas-timeline'
export type { CanvasTiming, TimedCanvasItem } from '../../../shared/canvas-timeline'

type RenderTiming = { item: { id: string }; start: number; end: number; previousEnd: number }
export function timelineForCanvas<T extends TimedCanvasItem>(items: T[], schedule?: readonly RenderTiming[]): { item: T; start: number; end: number; previousEnd: number }[] {
  items = items.filter(item => !item.hidden)
  if (!schedule || schedule.length !== items.length) return canvasTimeline(items)
  const byId = new Map(items.map(item => [item.id, item])), seen = new Set<string>()
  const resolved: { item: T; start: number; end: number; previousEnd: number }[] = []
  for (const entry of schedule) {
    const item = byId.get(entry.item.id)
    if (!item || seen.has(item.id) || ![entry.start, entry.end, entry.previousEnd].every(Number.isFinite)) return canvasTimeline(items)
    seen.add(item.id); resolved.push({ ...entry, item })
  }
  return resolved
}
export type CanvasPreviewFrame = { panelId: string; time: number; caption: string; timing?: readonly RenderTiming[] }
export function sameCanvasPreviewFrame(a: CanvasPreviewFrame | null, b: CanvasPreviewFrame | null): boolean {
  if (a === b) return true
  if (!a || !b || a.panelId !== b.panelId || a.time !== b.time || a.caption !== b.caption) return false
  const left = a.timing, right = b.timing
  if (left === right) return true
  if (!left || !right || left.length !== right.length) return false
  return left.every((entry, index) => { const other = right[index]; return entry.item.id === other.item.id && entry.start === other.start && entry.end === other.end && entry.previousEnd === other.previousEnd })
}
