/** Layer order stays in the source array; drawOrder only affects the animation. */
export interface TimedCanvasItem { id: string; duration: number; drawOrder?: number; wait?: number; cueOffset?: number }
export interface CanvasTiming<T extends TimedCanvasItem> { item: T; start: number; end: number; wait: number; previousEnd: number }
export function canvasTimeline<T extends TimedCanvasItem>(items: T[], anchors?: Map<string, number>): CanvasTiming<T>[] {
  const ordered = items.map((item, index) => ({ item, index })).sort((a, b) => (a.item.drawOrder ?? a.index) - (b.item.drawOrder ?? b.index) || a.index - b.index)
  let end = 0
  return ordered.map(({ item }, index) => {
    const wait = item.wait ?? (index === 0 ? .3 : .45), previousEnd = end, start = Math.max(previousEnd + wait, anchors?.get(item.id) ?? 0)
    end = start + item.duration
    return { item, start, end, wait, previousEnd }
  })
}
export function moveCanvasDrawOrder<T extends TimedCanvasItem>(items: T[], id: string, delta: -1 | 1): T[] {
  const ordered = canvasTimeline(items).map(({ item }) => item.id), index = ordered.indexOf(id), target = index + delta
  if (index < 0 || target < 0 || target >= ordered.length) return items
  ;[ordered[index], ordered[target]] = [ordered[target], ordered[index]]
  const ranks = new Map(ordered.map((key, rank) => [key, rank]))
  return items.map(item => ({ ...item, drawOrder: ranks.get(item.id) }))
}
/** Move an element to the target position without changing its layer. */
export function reorderCanvasDrawOrder<T extends TimedCanvasItem>(items: T[], id: string, targetId: string): T[] {
  const ordered = canvasTimeline(items).map(({ item }) => item.id), from = ordered.indexOf(id), to = ordered.indexOf(targetId)
  if (from < 0 || to < 0 || from === to) return items
  ordered.splice(to, 0, ordered.splice(from, 1)[0])
  const ranks = new Map(ordered.map((key, rank) => [key, rank]))
  return items.map(item => ({ ...item, drawOrder: ranks.get(item.id) }))
}
/** Reorder layers without changing the animation order or legacy default waits. */
export function moveCanvasLayer<T extends TimedCanvasItem>(items: T[], id: string, delta: -1 | 1): T[] {
  const index = items.findIndex(item => item.id === id), target = index + delta
  if (index < 0 || target < 0 || target >= items.length) return items
  const next = items.map((item, position) => ({ ...item, drawOrder: item.drawOrder ?? position, wait: item.wait ?? (position === 0 ? .3 : .45) }))
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
/** Progress through the final portion of a wait, leaving the pen stationary before it moves. */
export function penTravelProgress(time: number, previousEnd: number, start: number): number {
  const travel = Math.min(.45, start - previousEnd)
  return travel <= 0 ? 1 : Math.max(0, Math.min(1, (time - (start - travel)) / travel))
}

export interface CanvasPlaybackPanel {
  id: string
  narration: string
  cueNarration?: string
  holdSeconds: number
  items: TimedCanvasItem[]
}
export type CanvasPlaybackVoice =
  | { panelId: string; state: 'ready'; duration: number; captionIssue?: string; captions?: { text: string; start: number; duration: number }[] }
  | { panelId: string; state: 'empty' | 'missing' | 'stale' | 'unavailable' }
export interface CanvasPlaybackEntry {
  panelId: string
  start: number
  end: number
  drawingEnd: number
  voiceEnd: number
  holdStart: number
  items: CanvasTiming<TimedCanvasItem>[]
}
export type CanvasPlaybackSchedule =
  | { ok: true; duration: number; panels: CanvasPlaybackEntry[] }
  | { ok: false; issues: { panelId: string; reason: 'missing' | 'stale' | 'unavailable' | 'invalid' }[] }

/** Times are in seconds; element timings stay local to their canvas. */
export function buildCanvasPlaybackSchedule(panels: CanvasPlaybackPanel[], voices: CanvasPlaybackVoice[], allowSilent = false): CanvasPlaybackSchedule {
  const voicesByPanel = new Map(voices.map(voice => [voice.panelId, voice]))
  const issues: { panelId: string; reason: 'missing' | 'stale' | 'unavailable' | 'invalid' }[] = []
  const entries: CanvasPlaybackEntry[] = []
  let start = 0
  for (const panel of panels) {
    if (!Number.isFinite(panel.holdSeconds) || panel.holdSeconds < 0 || panel.items.some(item => !Number.isFinite(item.duration) || item.duration <= 0 || (item.wait !== undefined && (!Number.isFinite(item.wait) || item.wait < 0)))) {
      issues.push({ panelId: panel.id, reason: 'invalid' }); continue
    }
    const voice = voicesByPanel.get(panel.id)
    let duration = 0
    if (panel.narration.trim()) {
      if (!voice || voice.state !== 'ready') {
        if (!allowSilent) { issues.push({ panelId: panel.id, reason: voice?.state === 'stale' || voice?.state === 'unavailable' ? voice.state : 'missing' }); continue }
      } else {
        if (!Number.isFinite(voice.duration) || voice.duration <= 0) { issues.push({ panelId: panel.id, reason: 'invalid' }); continue }
        duration = voice.duration
      }
    }
    const anchors = new Map<string, number>()
    if (panel.cueNarration === panel.narration && voice?.state === 'ready' && voice.captions?.length && voice.captions.map(caption => caption.text).join('') === panel.narration) {
      for (const item of panel.items) {
        if (item.cueOffset === undefined) continue
        let offset = 0
        for (const caption of voice.captions) {
          const end = offset + caption.text.length
          if (item.cueOffset < end) { anchors.set(item.id, caption.start + caption.duration * Math.max(0, item.cueOffset - offset) / Math.max(1, caption.text.length)); break }
          offset = end
        }
      }
    }
    const items = canvasTimeline(panel.items, anchors), drawingDuration = items.at(-1)?.end ?? 0
    const drawingEnd = start + drawingDuration, voiceEnd = start + duration
    const holdStart = Math.max(drawingEnd, voiceEnd), end = holdStart + panel.holdSeconds
    entries.push({ panelId: panel.id, start, end, drawingEnd, voiceEnd, holdStart, items }); start = end
  }
  return issues.length ? { ok: false, issues } : { ok: true, duration: start, panels: entries }
}
