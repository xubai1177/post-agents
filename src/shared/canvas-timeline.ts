/** Layer order stays in the source array; drawOrder only affects the animation. */
export interface TimedCanvasItem { id: string; duration: number; drawOrder?: number; wait?: number; cueOffset?: number; hidden?: boolean; hideAt?: number }
/** Visibility is evaluated against local page playback time; editing ignores timed disappearance. */
export function canvasItemVisible(item: { hidden?: boolean; hideAt?: number }, time: number | null): boolean {
  return !item.hidden && (time === null || item.hideAt === undefined || time < item.hideAt)
}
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

/** Fit each generated group into its narration segment; manual elements keep their own timing. */
function anchoredCanvasTimeline<T extends TimedCanvasItem>(items: T[], anchors: Map<string, number>, voiceEnd: number): CanvasTiming<T>[] {
  const ordered = canvasTimeline(items).map(entry => entry.item)
  const result: CanvasTiming<T>[] = []
  let end = 0
  for (let i = 0; i < ordered.length;) {
    const anchor = anchors.get(ordered[i].id)
    if (anchor === undefined) {
      const item = ordered[i], wait = item.wait ?? (i === 0 ? .3 : .45), previousEnd = end, start = end + wait
      end = start + item.duration; result.push({ item, start, end, wait, previousEnd }); i++; continue
    }
    let next = i + 1
    while (next < ordered.length && anchors.get(ordered[next].id) === anchor) next++
    const nextAnchor = ordered.slice(next).map(item => anchors.get(item.id)).find(value => value !== undefined && value > anchor) ?? voiceEnd
    const group = ordered.slice(i, next)
    const desired = group.reduce((sum, item, index) => sum + item.duration + (item.wait ?? (i + index === 0 ? .3 : .45)), 0)
    const available = Math.max(0, nextAnchor - Math.max(end, anchor))
    // If manual edits have already passed the cue, continue rather than producing zero-length elements.
    const scale = available > 0 ? Math.min(1, available / desired) : 1
    for (const [index, item] of group.entries()) {
      const previousEnd = end, start = Math.max(end + (item.wait ?? (i + index === 0 ? .3 : .45)) * scale, anchor)
      end = start + item.duration * scale
      result.push({ item, start, end, wait: start - previousEnd, previousEnd })
    }
    i = next
  }
  return result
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
    if (panel.cueNarration === panel.narration && voice?.state === 'ready' && voice.captions?.length && voice.captions.map(caption => caption.text).join('').replace(/\s/g, '') === panel.narration.replace(/\s/g, '')) {
      for (const item of panel.items) {
        if (item.cueOffset === undefined) continue
        const cueOffset = panel.narration.slice(0, item.cueOffset).replace(/\s/g, '').length
        let offset = 0
        for (const caption of voice.captions) {
          const length = caption.text.replace(/\s/g, '').length, end = offset + length
          if (cueOffset < end) { anchors.set(item.id, caption.start + caption.duration * Math.max(0, cueOffset - offset) / Math.max(1, length)); break }
          offset = end
        }
      }
    }
    const visibleItems = panel.items.filter(item => !item.hidden)
    const items = anchors.size ? anchoredCanvasTimeline(visibleItems, anchors, duration) : canvasTimeline(visibleItems), drawingDuration = items.at(-1)?.end ?? 0
    const drawingEnd = start + drawingDuration, voiceEnd = start + duration
    // A static empty canvas still needs its configured display time.
    const holdStart = Math.max(drawingEnd, voiceEnd), end = holdStart + (holdStart === start ? panel.holdSeconds : 0)
    entries.push({ panelId: panel.id, start, end, drawingEnd, voiceEnd, holdStart, items }); start = end
  }
  return issues.length ? { ok: false, issues } : { ok: true, duration: start, panels: entries }
}
