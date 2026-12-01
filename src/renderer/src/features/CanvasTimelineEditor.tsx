import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, GripVertical, Minus, Pause, Play, Plus, RotateCcw } from 'lucide-react'
import { Button } from '../components/ui/button'
import { useMessage } from '../components/MessageProvider'
import { canvasTimeline, buildCanvasPlaybackSchedule, type CanvasTiming } from '../../../shared/canvas-timeline'
import type { CanvasProjectData } from '../../../shared/canvas-project'
import type { CanvasPlaybackMedia } from '../../../shared/canvas-playback'
import { nextCanvasPlaybackTime } from './canvas-audio-clock'
import { useCanvasPanelSize } from './canvas-panel-size'

type Item = CanvasProjectData['panels'][number]['items'][number]
type Props = { projectId: string; revision: string; dirty: boolean; onBusy: (busy: boolean) => void; data: CanvasProjectData; activePanel: number; selected: string | null; disabled: boolean; refresh: number; resetSignal: number; onSelect: (id: string) => void; onFrame: (panelId: string, time: number | null, caption: string, timing?: CanvasTiming<Item>[]) => void; onTiming: (panelId: string, timing: CanvasTiming<Item>[]) => void; onChangeItem: (id: string, patch: { wait?: number; duration?: number }) => void; onMove: (id: string, delta: -1 | 1) => void; onReorder: (id: string, target: string) => void; label: (item: Item) => string }
type Drag = { kind: 'move' | 'duration'; x: number; entry?: CanvasTiming<Item>; original: number }
const bound = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const rounded = (n: number) => Math.round(n * 10) / 10

export function CanvasTimelineEditor({ projectId, revision, dirty, onBusy, data, activePanel, selected, disabled, refresh, resetSignal, onSelect, onFrame, onTiming, onChangeItem, onMove, onReorder, label }: Props) {
  const showMessage = useMessage()
  const panel = data.panels[activePanel]
  const [media, setMedia] = useState<CanvasPlaybackMedia | null>(null), [message, setMessage] = useState(''), [loading, setLoading] = useState(false)
  const [captionIndex, setCaptionIndex] = useState<number | null>(null), [captionStart, setCaptionStart] = useState(''), [captionEnd, setCaptionEnd] = useState(''), [captionSaving, setCaptionSaving] = useState(false), [captionRefresh, setCaptionRefresh] = useState(0)
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [engaged, setEngaged] = useState(false), [open, setOpen] = useState(true), [zoom, setZoom] = useState(64), [drag, setDrag] = useState<Drag | null>(null), [dragDelta, setDragDelta] = useState(0)
  const [height, setHeight] = useCanvasPanelSize('timeline-height', 150, 150, 420)
  useEffect(() => { if (message) showMessage(message, true) }, [message, showMessage])
  const dragRef = useRef<Drag | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null), audioSource = useRef<string | null>(null), timeRef = useRef(time), last = useRef<number | null>(null), content = useRef<HTMLDivElement>(null), heightDrag = useRef<{ y: number; height: number } | null>(null)
  timeRef.current = time
  const signature = JSON.stringify([projectId, panel.id, panel.narration, data.voice, data.subtitles.enabled, refresh, captionRefresh])
  useEffect(() => {
    let live = true; setMedia(null); setCaptionIndex(null); setMessage(''); setLoading(true); setPlaying(false); setTime(0); setEngaged(false); onFrame(panel.id, null, '')
    const chosen = { ...data, assets: [], panels: [{ ...panel, background: { ...panel.background, image: null }, items: panel.items.map(item => ({ ...item, image: undefined })) }], activePanel: 0 }
    void window.canvasApi.playbackMedia(projectId, chosen, data.subtitles.enabled).then(result => { if (!live) return; if (result.ok) { setMedia(result.value); if (result.value.silentPanels?.includes(panel.id)) setMessage('配音未生成或需要更新，当前无声预览。') } else setMessage(result.error) }).catch(() => { if (live) setMessage('无法读取本页配音，请重试。') }).finally(() => { if (live) setLoading(false) })
    return () => { live = false; audio.current?.pause(); audio.current = null; audioSource.current = null }
  // Voice media depends on narration and voice settings; drawing timing is calculated locally.
  }, [signature])
  const clip = media?.media.find(value => value.panelId === panel.id), voiceDuration = media?.schedule.panels[0] ? media.schedule.panels[0].voiceEnd : 0
  const timingKey = JSON.stringify(panel.items.map(({ id, duration, drawOrder, wait, cueOffset }) => [id, duration, drawOrder, wait, cueOffset]))
  const timings = useMemo(() => { const voice = clip ? [{ panelId: panel.id, state: 'ready' as const, duration: voiceDuration, captions: clip.captions }] : []; const schedule = buildCanvasPlaybackSchedule([panel], voice, true); return schedule.ok ? schedule.panels[0].items as CanvasTiming<Item>[] : canvasTimeline(panel.items) }, [panel.id, timingKey, panel.narration, panel.cueNarration, panel.holdSeconds, clip, voiceDuration])
  const entries = useMemo(() => { const current = new Map(panel.items.map(item => [item.id, item])); return timings.map(entry => ({ ...entry, item: current.get(entry.item.id)! })) }, [timings, panel.items])
  const drawingEnd = entries.at(-1)?.end ?? 0
  const holdStart = Math.max(drawingEnd, voiceDuration), duration = holdStart || panel.holdSeconds, width = Math.max(520, (Math.max(duration, 3) + 1) * zoom)
  useEffect(() => { onTiming(panel.id, entries) }, [panel.id, entries, onTiming])
  const caption = data.subtitles.enabled ? clip?.captions.find(value => time >= value.start && time < value.start + value.duration)?.text ?? '' : ''
  useEffect(() => { if (engaged) onFrame(panel.id, time, caption, entries) }, [time, caption, engaged, onFrame, entries])
  useEffect(() => { if (!playing || disabled) { last.current = null; return }; let id = 0; const tick = (now: number) => { if (last.current !== null) { const delta = (now - last.current) / 1000; setTime(value => nextCanvasPlaybackTime(value, delta, duration, voiceDuration, clip ? audio.current : null, Boolean(clip))) }; last.current = now; id = requestAnimationFrame(tick) }; id = requestAnimationFrame(tick); return () => cancelAnimationFrame(id) }, [playing, disabled, duration, voiceDuration, clip])
  useEffect(() => { if (playing && time >= duration) setPlaying(false) }, [time, duration, playing])
  useEffect(() => {
    if (!playing || !clip || timeRef.current >= voiceDuration) { audio.current?.pause(); return }
    if (!audio.current || audioSource.current !== clip.audio) { audio.current?.pause(); audio.current = new Audio(clip.audio); audioSource.current = clip.audio }
    const player = audio.current; let live = true
    player.currentTime = timeRef.current
    void player.play().catch(() => { if (live) { setPlaying(false); setMessage('无法播放配音，请检查音频设备。') } })
    return () => { live = false; player.pause() }
  }, [playing, clip, voiceDuration])
  useEffect(() => { if (disabled) setPlaying(false) }, [disabled])
  useEffect(() => () => { audio.current?.pause(); onFrame(panel.id, null, '') }, [])
  const seek = (value: number) => { setPlaying(false); audio.current?.pause(); setEngaged(true); setTime(bound(value, 0, duration)) }
  const reset = () => { setPlaying(false); setEngaged(false); setTime(0); onFrame(panel.id, null, '') }
  useEffect(() => { reset() }, [resetSignal])
  useEffect(() => { setTime(value => Math.min(value, duration)) }, [duration])
  const begin = (event: React.PointerEvent<HTMLButtonElement>, value: Drag) => { if (disabled) return; event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = value; setDrag(value); setDragDelta(0); setPlaying(false) }
  const finishAt = (clientX: number) => { const drag = dragRef.current; dragRef.current = null; if (!drag) return; const delta = (clientX - drag.x) / zoom; if (Math.abs(delta) >= .05 && drag.entry) onChangeItem(drag.entry.item.id, drag.kind === 'duration' ? { duration: rounded(bound(drag.original + delta, .1, 12)), wait: rounded(bound(drag.entry.wait, 0, 60)) } : { wait: rounded(bound(drag.original + delta, 0, 60)), duration: rounded(bound(drag.entry.end - drag.entry.start, .1, 12)) }); setDrag(null); setDragDelta(0) }
  useEffect(() => {
    const handleSpace = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || disabled || loading || (!!panel.narration.trim() && !media) || !duration) return
      const target = event.target
      if (!(target instanceof HTMLElement) || target.closest('input, textarea, select, button, [contenteditable="true"], [role="dialog"]')) return
      event.preventDefault(); setEngaged(true); if (!playing && time >= duration) setTime(0); setPlaying(value => !value)
    }
    window.addEventListener('keydown', handleSpace)
    return () => window.removeEventListener('keydown', handleSpace)
  }, [disabled, loading, panel.narration, media, duration, playing, time])
  useEffect(() => { const up = (event: PointerEvent) => finishAt(event.clientX); const move = (event: PointerEvent) => { if (dragRef.current) setDragDelta((event.clientX - dragRef.current.x) / zoom) }; const cancelDrag = () => { dragRef.current = null; setDrag(null); setDragDelta(0) }; window.addEventListener('pointerup', up); window.addEventListener('pointermove', move); window.addEventListener('pointercancel', cancelDrag); return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointermove', move); window.removeEventListener('pointercancel', cancelDrag) } }, [zoom, onChangeItem])
  const moveOrder = (from: string, to: string) => { const a = entries.findIndex(e => e.item.id === from), b = entries.findIndex(e => e.item.id === to); if (a >= 0 && b >= 0 && a !== b) onReorder(from, to) }
  const [orderDrag, setOrderDrag] = useState<string | null>(null)
  const chosenCaption = captionIndex === null ? null : clip?.captions[captionIndex]
  const showOrderActions = !chosenCaption && !!selected && entries.some(entry => entry.item.id === selected)
  const visibleHeight = Math.max(height, message || showOrderActions || chosenCaption ? 170 : 150)
  const selectCaption = (index: number) => { const value = clip?.captions[index]; if (!value) return; setCaptionIndex(index); setCaptionStart(value.start.toFixed(2)); setCaptionEnd((value.start + value.duration).toFixed(2)); seek(value.start) }
  const saveCaption = async () => { if (dirty) { showMessage('请先保存工程，再调整字幕时间。', true); return }; if (!clip || captionIndex === null || captionSaving) return; const start = Number(captionStart), end = Number(captionEnd); if (!captionStart.trim() || !captionEnd.trim() || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > voiceDuration + .000001) { setMessage('字幕时间无效，请检查开始和结束时间。'); return }; const next = clip.captions.map((item, index) => index === captionIndex ? { ...item, start, duration: end - start } : item); setCaptionSaving(true); onBusy(true); setMessage(''); try { const result = await window.canvasApi.updateCaptionTimes(projectId, revision, panel.id, clip.captions, next); if (!result.ok) setMessage(result.error); else { setCaptionIndex(null); setCaptionRefresh(value => value + 1) } } catch { setMessage('保存字幕时间失败，请重试。') } finally { setCaptionSaving(false); onBusy(false) } }
  return <section className="wb-timeline" aria-label="当前画布时间轴" style={{ height: open ? visibleHeight : undefined }}>
    {open && <div className="wb-timeline-resizer" role="separator" tabIndex={0} aria-label="调整时间轴高度" aria-orientation="horizontal" aria-valuenow={visibleHeight} aria-valuemin={150} aria-valuemax={420} onPointerDown={e => { heightDrag.current = { y: e.clientY, height }; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={e => { if (heightDrag.current) setHeight(bound(heightDrag.current.height + heightDrag.current.y - e.clientY, 150, 420)) }} onPointerUp={() => { heightDrag.current = null }} onPointerCancel={() => { heightDrag.current = null }} onKeyDown={e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setHeight(bound(height + (e.key === 'ArrowUp' ? 20 : -20), 150, 420)) } }}/ >}
    <div className="wb-timeline-toolbar">
      <strong className="wb-timeline-title">时间轴</strong>
      <Button size="icon-sm" variant="ghost" className="wb-timeline-play" aria-label={playing ? '暂停播放' : '播放当前画布'} title={playing ? '暂停' : '播放'} disabled={disabled || loading || (!!panel.narration.trim() && !media) || !duration} onClick={() => { setEngaged(true); if (time >= duration) setTime(0); setPlaying(!playing) }}>{playing ? <Pause aria-hidden="true"/> : <Play aria-hidden="true"/>}</Button>
      <input className="wb-timeline-progress" type="range" aria-label="当前画布播放进度" min="0" max={duration || 1} step="0.05" value={Math.min(time, duration)} disabled={disabled || !duration} onChange={e => seek(Number(e.target.value))}/>
      <span className="wb-timeline-clock" aria-label={`当前 ${time.toFixed(1)} 秒，总计 ${duration.toFixed(1)} 秒`}>{time.toFixed(1)} <span>/</span> {duration.toFixed(1)}<small> 秒</small></span>
      <Button size="icon-sm" variant="ghost" aria-label="退出预览" title="退出预览" disabled={!engaged} onClick={reset}><RotateCcw aria-hidden="true"/></Button>
      <span className="wb-timeline-divider" aria-hidden="true"/>
      <div className="wb-timeline-scale" aria-label="时间轴缩放"><Button size="icon-sm" variant="ghost" aria-label="缩小时间轴" title="缩小时间轴" disabled={zoom <= 24} onClick={() => setZoom(old => Math.max(24, old - 16))}><Minus aria-hidden="true"/></Button><Button size="icon-sm" variant="ghost" aria-label="放大时间轴" title="放大时间轴" disabled={zoom >= 160} onClick={() => setZoom(old => Math.min(160, old + 16))}><Plus aria-hidden="true"/></Button></div>
      <Button size="icon-sm" variant="ghost" aria-label={open ? '收起时间轴' : '展开时间轴'} title={open ? '收起时间轴' : '展开时间轴'} aria-expanded={open} onClick={() => { setOpen(!open); if (open) reset() }}>{open ? <ChevronDown aria-hidden="true"/> : <ChevronUp aria-hidden="true"/>}</Button>
    </div>
    {open && <><div className="wb-timeline-body"><div className="wb-timeline-labels"><span>时间</span><span>绘制</span><span>字幕</span></div><div className="wb-timeline-scroll"><div ref={content} className="wb-timeline-content" style={{ width }}><div className="wb-timeline-ruler" onPointerDown={e => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); seek((e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom) } }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) seek((e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom) }}><span>{Array.from({ length: Math.ceil(width / zoom) }, (_, i) => <i key={i} style={{ left: i * zoom }}>{i}s</i>)}</span></div><div className="wb-timeline-lane">{entries.map((entry, index) => <div key={entry.item.id} className={`wb-timeline-clip ${selected === entry.item.id ? 'selected' : ''}`} style={{ left: (entry.start + (drag?.kind === 'move' && drag.entry?.item.id === entry.item.id ? bound(drag.original + dragDelta, 0, 60) - drag.original : 0)) * zoom, width: Math.max((drag?.kind === 'duration' && drag.entry?.item.id === entry.item.id ? bound(drag.original + dragDelta, .1, 12) : (entry.end - entry.start)) * zoom, 20) }} onDragOver={e => { if (orderDrag) e.preventDefault() }} onDrop={e => { e.preventDefault(); if (orderDrag) moveOrder(orderDrag, entry.item.id); setOrderDrag(null) }} onDragEnd={() => setOrderDrag(null)}><button type="button" className="wb-timeline-order" draggable={!disabled} aria-label={`拖动排序 ${label(entry.item)}`} onDragStart={e => { e.stopPropagation(); setOrderDrag(entry.item.id); e.dataTransfer.setData('text/plain', entry.item.id) }}><GripVertical aria-hidden="true"/></button><button type="button" className="wb-timeline-clip-body" aria-label={`选择或拖动 ${label(entry.item)}，开始 ${entry.start.toFixed(1)} 秒`} onClick={() => { setCaptionIndex(null); reset(); onSelect(entry.item.id) }} onPointerDown={e => begin(e, { kind: 'move', x: e.clientX, entry, original: entry.wait })} onPointerMove={e => { if (dragRef.current && e.currentTarget.hasPointerCapture(e.pointerId)) setDragDelta((e.clientX - dragRef.current.x) / zoom) }} onPointerUp={event => finishAt(event.clientX)} onPointerCancel={() => { dragRef.current = null; setDrag(null); setDragDelta(0) }}>{index + 1} {label(entry.item)}</button><button type="button" className="wb-timeline-handle" aria-label={`调整 ${label(entry.item)} 的绘制时长`} onPointerDown={e => begin(e, { kind: 'duration', x: e.clientX, entry, original: entry.end - entry.start })} onPointerMove={e => { if (dragRef.current && e.currentTarget.hasPointerCapture(e.pointerId)) setDragDelta((e.clientX - dragRef.current.x) / zoom) }} onPointerUp={event => finishAt(event.clientX)} onPointerCancel={() => { dragRef.current = null; setDrag(null); setDragDelta(0) }}/></div>)}</div><div className="wb-timeline-lane">{clip && data.subtitles.enabled ? clip.captions.map((value, index) => <button type="button" className="wb-timeline-caption" key={index} title={value.text} style={{ left: value.start * zoom, width: value.duration * zoom }} onClick={() => selectCaption(index)} aria-pressed={captionIndex === index}>{value.text}</button>) : <span className="wb-timeline-empty">{data.subtitles.enabled ? '暂无字幕' : '字幕已关闭'}</span>}</div><div className="wb-timeline-playhead" style={{ left: time * zoom }} aria-hidden="true"/></div></div></div>{(showOrderActions || chosenCaption) && <div className="wb-timeline-footer">{chosenCaption && <><strong title={chosenCaption.text}>字幕时间</strong><label>开始 <input type="number" min="0" max={voiceDuration} step="0.01" value={captionStart} disabled={disabled || captionSaving} onChange={event => setCaptionStart(event.target.value)}/></label><label>结束 <input type="number" min="0" max={voiceDuration} step="0.01" value={captionEnd} disabled={disabled || captionSaving} onChange={event => setCaptionEnd(event.target.value)}/></label><Button size="sm" disabled={disabled || captionSaving} onClick={() => void saveCaption()}>{captionSaving ? '保存中…' : '保存'}</Button><Button size="sm" variant="ghost" disabled={captionSaving} onClick={() => setCaptionIndex(null)}>取消</Button></>}{selected && showOrderActions && <><span>绘制顺序</span><Button size="sm" variant="ghost" disabled={entries[0]?.item.id === selected || disabled} onClick={() => onMove(selected, -1)}>提前</Button><Button size="sm" variant="ghost" disabled={entries.at(-1)?.item.id === selected || disabled} onClick={() => onMove(selected, 1)}>延后</Button></>}</div>}</>}
  </section>
}
