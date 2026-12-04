import { Download, Pause, Play, RotateCcw } from 'lucide-react'
import runningGirl from '../assets/canvas-running-sprites-v1.png'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { useMessage } from '../components/MessageProvider'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { playbackPage, staticCanvasFrameKey, type CanvasPlaybackMedia } from '../../../shared/canvas-playback'
import type { CanvasProjectData } from '../../../shared/canvas-project'
import { drawCaption } from './canvas-subtitles'
import { loadCanvasFonts, subtitleFont } from './canvas-free-fonts'

type Props = { open: boolean; onOpenChange: (open: boolean) => void; projectId: string; revision: string; data: CanvasProjectData; dirty: boolean; scope: 'current' | 'all'; autoExport: boolean; images: Map<string, HTMLImageElement>; paint: (canvas: HTMLCanvasElement, panel: CanvasProjectData['panels'][number], time: number, schedule?: { item: { id: string }; start: number; end: number; previousEnd: number }[]) => void; onBusy: (busy: boolean) => void }
export function CanvasPlaybackDialog({ open, onOpenChange, projectId, revision, data, dirty, scope, autoExport, images, paint, onBusy }: Props) {
  const showMessage = useMessage()
  const subtitles = data.subtitles.enabled
  const [media, setMedia] = useState<CanvasPlaybackMedia | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  const [frameProgress, setFrameProgress] = useState<number | null>(null)
  const [exportStarted, setExportStarted] = useState(false)
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [exporting, setExporting] = useState(false), [finishing, setFinishing] = useState(false), [progress, setProgress] = useState(''), [saved, setSaved] = useState('')
  useEffect(() => { if (error) showMessage(error, true) }, [error, showMessage])
  useEffect(() => { if (saved) showMessage(`视频已保存：${saved}`) }, [saved, showMessage])
  useEffect(() => { if (media?.silentPanels?.length) showMessage(`部分画布配音未生成或需要更新：${media.silentPanels.map(id => snapshot.current.panels.find(panel => panel.id === id)?.name ?? '画布').join('、')}。`, true) }, [media, showMessage])
  const canvas = useRef<HTMLCanvasElement>(null), audio = useRef<HTMLAudioElement | null>(null), currentAudio = useRef(''), clock = useRef<number | null>(null), cancel = useRef(false), job = useRef<string | null>(null), fetchId = useRef(0), autoStarted = useRef(false)
  const snapshot = useRef(data), active = useRef(data.activePanel), startScope = useRef(scope)
  useEffect(() => { if (!open) autoStarted.current = false; if (open) { snapshot.current = structuredClone(data); active.current = data.activePanel; startScope.current = scope; setTime(0); setPlaying(false); setSaved('') } }, [open])
  useEffect(() => {
    if (!open) return
    const serial = ++fetchId.current; setMedia(null); setError(''); setLoading(true)
    const value = snapshot.current, chosen = startScope.current === 'current' ? { ...value, panels: [value.panels[active.current]], activePanel: 0 } : value
    void Promise.all([window.canvasApi.playbackMedia(projectId, chosen, subtitles), loadCanvasFonts([...chosen.panels.flatMap(panel => panel.items), ...(subtitles ? [{ kind: 'text', fontFamily: chosen.subtitles.fontFamily ?? subtitleFont }] : [])])]).then(([result]) => { if (serial !== fetchId.current) return; if (result.ok) setMedia(result.value); else setError(result.error) }).catch(() => { if (serial === fetchId.current) setError('无法准备预览，请重试。') }).finally(() => { if (serial === fetchId.current) setLoading(false) })
    return () => { fetchId.current++ }
  }, [open, projectId, subtitles])
  useEffect(() => { if (!playing || !media) { clock.current = null; return }; let frame = 0; const tick = (now: number) => { if (clock.current !== null) { const delta = (now - clock.current) / 1000; setTime(value => Math.min(media.schedule.duration, value + delta)) }; clock.current = now; frame = requestAnimationFrame(tick) }; frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame) }, [playing, media])
  useEffect(() => { if (media && playing && time >= media.schedule.duration) setPlaying(false) }, [media, time, playing])
  const renderFrame = useCallback((target: HTMLCanvasElement, source: CanvasProjectData, playback: CanvasPlaybackMedia, at: number, withCaptions: boolean) => {
    const entry = playbackPage(playback.schedule, at); if (!entry) return
    const panel = source.panels.find(item => item.id === entry.panelId); if (!panel) return
    const width = panel.ratio === 'vertical' ? 720 : 1280, height = panel.ratio === 'vertical' ? 1280 : 720
    if (target.width !== width || target.height !== height) { target.width = width; target.height = height }
    const local = Math.max(0, at - entry.start); paint(target, panel, local, entry.items)
    if (withCaptions) { const caption = playback.media.find(item => item.panelId === panel.id)?.captions.find(item => local >= item.start && local < item.start + item.duration); if (caption) drawCaption(target, caption.text, source.subtitles) }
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
    setPlaying(false); audio.current?.pause(); setExporting(true); onBusy(true); setError(''); setSaved(''); setProgress('正在准备导出…'); setFrameProgress(null); setExportStarted(false); cancel.current = false
    try {
      const started = await window.canvasApi.movieStart(projectId, revision, snapshot.current, subtitles)
      if (!started.ok) throw new Error(started.error)
      if (!started.value) { setProgress(''); return }
      const { jobId, frames, media: exportMedia } = started.value; job.current = jobId; setFrameProgress(0); setExportStarted(true)
      if (cancel.current) return
      await Promise.all([loadCanvasFonts([...snapshot.current.panels.flatMap(panel => panel.items), ...(subtitles ? [{ kind: 'text', fontFamily: snapshot.current.subtitles.fontFamily ?? subtitleFont }] : [])]), ...[...images.values()].map(image => image.decode())])
      const frameCanvas = document.createElement('canvas')
      let previousKey: string | null = null, previousBytes: Uint8Array | null = null
      for (let index = 0; index < frames; index++) {
        if (cancel.current) return
        const at = index / 30, key = staticCanvasFrameKey(snapshot.current, exportMedia, at, subtitles)
        let bytes: Uint8Array | null = key && key === previousKey ? previousBytes : null
        if (!bytes) {
          renderFrame(frameCanvas, snapshot.current, exportMedia, at, subtitles)
          const blob = await new Promise<Blob>((resolve, reject) => frameCanvas.toBlob(value => value ? resolve(value) : reject(new Error('画面生成失败。')), 'image/png'))
          bytes = new Uint8Array(await blob.arrayBuffer()); previousKey = key; previousBytes = key ? bytes : null
        }
        const result = await window.canvasApi.movieFrame(jobId, index, bytes)
        if (!result.ok) throw new Error(result.error)
        if (index % 15 === 0 || index + 1 === frames) { setProgress(`正在绘制画面 ${index + 1} / ${frames} 帧`); setFrameProgress(Math.floor((index + 1) / frames * 100)) }
      }
      if (cancel.current) return
      setFinishing(true); setFrameProgress(null); setProgress('正在合成视频…'); const result = await window.canvasApi.movieFinish(jobId); job.current = null
      if (!result.ok) throw new Error(result.error)
      setSaved(result.value); setProgress('导出完成')
    } catch (cause) { setProgress('导出失败'); setError(cause instanceof Error ? cause.message : '视频导出失败，请重试。') }
    finally { if (job.current) { await window.canvasApi.movieCancel(job.current); job.current = null }; if (cancel.current) setProgress('已取消导出'); setFinishing(false); setExportStarted(false); setExporting(false); onBusy(false) }
  }
  useEffect(() => { if (open && autoExport && media && !loading && !autoStarted.current) { autoStarted.current = true; void exportMovie() } }, [open, autoExport, media, loading])
  const entry = media && playbackPage(media.schedule, time), currentIndex = entry ? snapshot.current.panels.findIndex(panel => panel.id === entry.panelId) : -1
  return <Dialog open={open} onOpenChange={close}><DialogContent className="wb-playback-dialog" onEscapeKeyDown={event => { if (exporting) event.preventDefault() }} onPointerDownOutside={event => { if (exporting) event.preventDefault() }} showCloseButton={!exporting}>
    <DialogHeader><DialogTitle>{scope === 'all' ? '完整工程预览' : '当前画布预览'}</DialogTitle><DialogDescription>预览画面、配音与字幕的播放效果。</DialogDescription></DialogHeader>
    {loading && <p role="status">正在准备预览…</p>}
    <div className="wb-playback-stage"><canvas ref={canvas} aria-label="视频预览画面"/>{exporting && exportStarted && <div className="wb-export-overlay"><div className="wb-generation-loading-content" role="status" aria-live="polite"><span className="wb-running-person" aria-hidden="true" style={{ backgroundImage: `url(${runningGirl})` }}/><strong>{cancel.current ? '正在取消导出…' : '正在导出视频…'}</strong><div className="wb-project-progress"><span className="wb-project-progress-label"><span>{progress}</span>{frameProgress !== null && !cancel.current && <span>{frameProgress}%</span>}</span><span className="wb-generation-progress-track wb-project-progress-track" role="progressbar" aria-label="画面绘制进度" aria-valuemin={0} aria-valuemax={100} {...(frameProgress !== null && !cancel.current ? { 'aria-valuenow': frameProgress, 'aria-valuetext': `画面绘制 ${frameProgress}%` } : { 'aria-valuetext': progress })}><span className={frameProgress !== null && !cancel.current ? 'is-determinate' : 'is-indeterminate'} style={frameProgress !== null && !cancel.current ? { width: `${frameProgress}%` } : undefined}/></span></div><Button variant="outline" size="sm" disabled={finishing || cancel.current} onClick={() => { cancel.current = true; setProgress('正在取消…') }}>取消导出</Button></div></div>}</div>
    <div className="wb-playback-controls"><Button size="icon-sm" aria-label={playing ? '暂停' : '播放'} title={playing ? '暂停' : '播放'} disabled={!media || loading || exporting || !media.schedule.duration} onClick={() => { if (playing) setPlaying(false); else { if (time >= media!.schedule.duration) setTime(0); setPlaying(true) } }}>{playing ? <Pause aria-hidden="true"/> : <Play aria-hidden="true"/>}</Button><Button size="icon-sm" variant="ghost" aria-label="重播" title="重播" disabled={!media || exporting} onClick={() => { setTime(0); setPlaying(true) }}><RotateCcw aria-hidden="true"/></Button><input type="range" aria-label="预览进度" min={0} max={media?.schedule.duration || 1} step="0.05" value={time} disabled={!media || exporting} onChange={event => { setPlaying(false); setTime(Number(event.target.value)); currentAudio.current = ''; audio.current?.pause() }}/><span>{time.toFixed(1)} / {(media?.schedule.duration ?? 0).toFixed(1)} 秒</span></div>
    <div className="wb-playback-options"><div className="wb-playback-meta"><span>{currentIndex >= 0 ? `画布 ${currentIndex + 1} / ${snapshot.current.panels.length}` : '—'}</span><span>{subtitles ? '字幕已开启' : '字幕已关闭'}</span></div><div className="wb-playback-actions">{saved && <Button size="sm" variant="outline" onClick={() => void window.canvasApi.movieReveal()}>打开文件位置</Button>}{scope === 'all' && <Button size="sm" disabled={!media || loading || exporting} onClick={() => void exportMovie()}><Download aria-hidden="true"/>导出 MP4</Button>}</div></div>
    {!exporting && progress && <p className="wb-playback-status" role="status">{progress}</p>}
  </DialogContent></Dialog>
}
