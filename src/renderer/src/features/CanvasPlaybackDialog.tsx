import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { playbackPage, type CanvasPlaybackMedia } from '../../../shared/canvas-playback'
import type { CanvasProjectData } from '../../../shared/canvas-project'

type Props = { open: boolean; onOpenChange: (open: boolean) => void; projectId: string; revision: string; data: CanvasProjectData; dirty: boolean; scope: 'current' | 'all'; autoExport: boolean; images: Map<string, HTMLImageElement>; paint: (canvas: HTMLCanvasElement, panel: CanvasProjectData['panels'][number], time: number) => void; onBusy: (busy: boolean) => void }
function drawCaption(canvas: HTMLCanvasElement, text: string): void {
  const ctx = canvas.getContext('2d'); if (!ctx || !text) return
  const size = Math.round(canvas.width * .033), lineHeight = size * 1.35, maxWidth = canvas.width * .88
  ctx.save(); ctx.font = `600 ${size}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  const lines: string[] = []; let line = ''
  for (const char of text) { const next = line + char; if (line && ctx.measureText(next).width > maxWidth) { lines.push(line); line = char } else line = next }
  if (line) lines.push(line)
  const width = Math.min(canvas.width * .94, Math.max(...lines.map(item => ctx.measureText(item).width)) + size * 1.2), height = lines.length * lineHeight + size * .6, bottom = canvas.height * .95
  ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.beginPath(); ctx.roundRect((canvas.width-width)/2, bottom-height, width, height, size*.3); ctx.fill(); ctx.fillStyle = '#fff'
  lines.forEach((value, index) => ctx.fillText(value, canvas.width/2, bottom-height+size*.3+lineHeight*(index+.5))); ctx.restore()
}
export function CanvasPlaybackDialog({ open, onOpenChange, projectId, revision, data, dirty, scope, autoExport, images, paint, onBusy }: Props) {
  const [subtitles, setSubtitles] = useState(true), [media, setMedia] = useState<CanvasPlaybackMedia | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [exporting, setExporting] = useState(false), [finishing, setFinishing] = useState(false), [progress, setProgress] = useState(''), [saved, setSaved] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null), audio = useRef<HTMLAudioElement | null>(null), currentAudio = useRef(''), clock = useRef<number | null>(null), cancel = useRef(false), job = useRef<string | null>(null), fetchId = useRef(0), autoStarted = useRef(false)
  const snapshot = useRef(data), active = useRef(data.activePanel), startScope = useRef(scope)
  useEffect(() => { if (!open) autoStarted.current = false; if (open) { snapshot.current = structuredClone(data); active.current = data.activePanel; startScope.current = scope; setTime(0); setPlaying(false); setSaved('') } }, [open])
  useEffect(() => {
    if (!open) return
    const serial = ++fetchId.current; setMedia(null); setError(''); setLoading(true)
    const value = snapshot.current, chosen = startScope.current === 'current' ? { ...value, panels: [value.panels[active.current]], activePanel: 0 } : value
    void window.canvasApi.playbackMedia(projectId, chosen, subtitles).then(result => { if (serial !== fetchId.current) return; if (result.ok) setMedia(result.value); else setError(result.error) }).catch(() => { if (serial === fetchId.current) setError('无法准备预览，请重试。') }).finally(() => { if (serial === fetchId.current) setLoading(false) })
    return () => { fetchId.current++ }
  }, [open, projectId, subtitles])
  useEffect(() => { if (!playing || !media) { clock.current = null; return }; let frame = 0; const tick = (now: number) => { if (clock.current !== null) { const delta = (now - clock.current) / 1000; setTime(value => Math.min(media.schedule.duration, value + delta)) }; clock.current = now; frame = requestAnimationFrame(tick) }; frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame) }, [playing, media])
  useEffect(() => { if (media && playing && time >= media.schedule.duration) setPlaying(false) }, [media, time, playing])
  const renderFrame = useCallback((target: HTMLCanvasElement, source: CanvasProjectData, playback: CanvasPlaybackMedia, at: number, withCaptions: boolean) => {
    const entry = playbackPage(playback.schedule, at); if (!entry) return
    const panel = source.panels.find(item => item.id === entry.panelId); if (!panel) return
    const width = panel.ratio === 'vertical' ? 720 : 1280, height = panel.ratio === 'vertical' ? 1280 : 720
    if (target.width !== width || target.height !== height) { target.width = width; target.height = height }
    const local = Math.max(0, at - entry.start); paint(target, panel, local)
    if (withCaptions) { const caption = playback.media.find(item => item.panelId === panel.id)?.captions.find(item => local >= item.start && local < item.start + item.duration); if (caption) drawCaption(target, caption.text) }
  }, [paint])
  useEffect(() => { if (canvas.current && media) renderFrame(canvas.current, snapshot.current, media, time, subtitles) }, [media, time, subtitles, renderFrame])
  useEffect(() => {
    if (!media || !playing) { audio.current?.pause(); return }
    const entry = playbackPage(media.schedule, time), voice = entry && media.media.find(item => item.panelId === entry.panelId)
    if (!entry || !voice || time >= entry.voiceEnd) { audio.current?.pause(); return }
    if (currentAudio.current !== entry.panelId || !audio.current) { audio.current?.pause(); audio.current = new Audio(voice.audio); currentAudio.current = entry.panelId }
    const player = audio.current, local = Math.max(0, time - entry.start)
    if (Math.abs(player.currentTime - local) > .25) player.currentTime = local
    if (player.paused) void player.play().catch(() => { setPlaying(false); setError('无法播放配音，请检查音频设备后重试。') })
  }, [media, time, playing])
  useEffect(() => { if (!open) { audio.current?.pause(); audio.current = null; currentAudio.current = ''; setPlaying(false) }; return () => { if (!open) audio.current?.pause() } }, [open])
  const close = (next: boolean) => { if (!next && exporting) { cancel.current = true; return }; onOpenChange(next) }
  const exportMovie = async () => {
    if (dirty) { setError('请先关闭预览并保存工程，再导出视频。'); return }
    if (scope !== 'all') { setError('请从完整工程预览中导出。'); return }
    setPlaying(false); audio.current?.pause(); setExporting(true); onBusy(true); setError(''); setSaved(''); setProgress('正在准备导出…'); cancel.current = false
    try {
      const started = await window.canvasApi.movieStart(projectId, revision, snapshot.current, subtitles)
      if (!started.ok) throw new Error(started.error)
      if (!started.value) { setProgress(''); return }
      const { jobId, frames, media: exportMedia } = started.value; job.current = jobId
      if (cancel.current) return
      await Promise.all([...images.values()].map(image => image.decode()))
      const frameCanvas = document.createElement('canvas')
      for (let index = 0; index < frames; index++) {
        if (cancel.current) return
        renderFrame(frameCanvas, snapshot.current, exportMedia, index / 30, subtitles)
        const blob = await new Promise<Blob>((resolve, reject) => frameCanvas.toBlob(value => value ? resolve(value) : reject(new Error('画面生成失败。')), 'image/png'))
        const result = await window.canvasApi.movieFrame(jobId, index, new Uint8Array(await blob.arrayBuffer()))
        if (!result.ok) throw new Error(result.error)
        if (index % 15 === 0 || index + 1 === frames) setProgress(`正在绘制画面 ${index + 1} / ${frames} 帧`)
      }
      if (cancel.current) return
      setFinishing(true); setProgress('正在合成视频…'); const result = await window.canvasApi.movieFinish(jobId); job.current = null
      if (!result.ok) throw new Error(result.error)
      setSaved(result.value); setProgress('导出完成')
    } catch (cause) { setProgress('导出失败'); setError(cause instanceof Error ? cause.message : '视频导出失败，请重试。') }
    finally { if (job.current) { await window.canvasApi.movieCancel(job.current); job.current = null }; if (cancel.current) setProgress('已取消导出'); setFinishing(false); setExporting(false); onBusy(false) }
  }
  useEffect(() => { if (open && autoExport && media && !loading && !autoStarted.current) { autoStarted.current = true; void exportMovie() } }, [open, autoExport, media, loading])
  const entry = media && playbackPage(media.schedule, time), currentIndex = entry ? snapshot.current.panels.findIndex(panel => panel.id === entry.panelId) : -1
  return <Dialog open={open} onOpenChange={close}><DialogContent className="wb-playback-dialog" onEscapeKeyDown={event => { if (exporting) event.preventDefault() }} onPointerDownOutside={event => { if (exporting) event.preventDefault() }} showCloseButton={!exporting}>
    <DialogHeader><DialogTitle>{scope === 'all' ? '完整工程预览' : '当前画布预览'}</DialogTitle><DialogDescription>预览画面、配音与字幕的播放效果。</DialogDescription></DialogHeader>
    {error && <p role="alert" className="wb-playback-error">{error}</p>}{loading && <p role="status">正在准备预览…</p>}
    <div className="wb-playback-stage"><canvas ref={canvas} aria-label="视频预览画面"/></div>
    <div className="wb-playback-controls"><Button disabled={!media || loading || exporting || !media.schedule.duration} onClick={() => { if (playing) setPlaying(false); else { if (time >= media!.schedule.duration) setTime(0); setPlaying(true) } }}>{playing ? '暂停' : '播放'}</Button><Button variant="outline" disabled={!media || exporting} onClick={() => { setTime(0); setPlaying(true) }}>重播</Button><input type="range" aria-label="预览进度" min={0} max={media?.schedule.duration || 1} step="0.05" value={time} disabled={!media || exporting} onChange={event => { setPlaying(false); setTime(Number(event.target.value)); currentAudio.current = ''; audio.current?.pause() }}/><span>{time.toFixed(1)} / {(media?.schedule.duration ?? 0).toFixed(1)} 秒</span></div>
    <div className="wb-playback-options"><span>{currentIndex >= 0 ? `画布 ${currentIndex + 1} / ${snapshot.current.panels.length}` : '—'}</span><label><input type="checkbox" checked={subtitles} disabled={exporting} onChange={event => { setPlaying(false); setSubtitles(event.target.checked) }}/> 显示字幕</label>{scope === 'all' && <Button variant="outline" disabled={!media || loading || exporting} onClick={() => void exportMovie()}>导出 MP4</Button>}{exporting && <Button variant="outline" disabled={finishing} onClick={() => { cancel.current = true; setProgress('正在取消…') }}>取消导出</Button>}</div>
    {progress && <p role="status">{progress}</p>}{saved && <div className="wb-playback-result"><span>已保存：{saved}</span><Button size="sm" variant="outline" onClick={() => void window.canvasApi.movieReveal()}>打开文件位置</Button></div>}
  </DialogContent></Dialog>
}
