import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { useMessage } from '../components/MessageProvider'
import type { CanvasProjectData, CanvasVoiceStatus } from '../../../shared/canvas-project'
import type { VoiceConfig } from '../../../shared/whiteboard'

type Props = { projectId: string | null; revision: string | null; data: CanvasProjectData; activePanel: number; dirty: boolean; disabled: boolean; refreshToken: number; mode?: 'page' | 'batch'; onBusy: (busy: boolean) => void; onGenerated: () => void }
const labels: Record<CanvasVoiceStatus['state'], string> = { empty: '无旁白', missing: '未生成', ready: '已生成', stale: '需要更新', unavailable: '语音配置不可用' }
export function CanvasVoicePanel({ projectId, revision, data, activePanel, dirty, disabled, refreshToken, mode = 'page', onBusy, onGenerated }: Props) {
  const showMessage = useMessage()
  const [configs, setConfigs] = useState<VoiceConfig[]>([]), [configError, setConfigError] = useState(''), [configsLoaded, setConfigsLoaded] = useState(false)
  const [statuses, setStatuses] = useState<CanvasVoiceStatus[]>([]), [statusError, setStatusError] = useState(''), [error, setError] = useState('')
  const [generating, setGenerating] = useState<string | null>(null), [failed, setFailed] = useState<Record<string, string>>({}), [refresh, setRefresh] = useState(0)
  const request = useRef(0)
  const voice = data.voice, panel = data.panels[activePanel], snapshot = { voice, panels: data.panels.map(({ id, narration }) => ({ id, narration })) }
  const signature = JSON.stringify([voice, data.panels.map(item => [item.id, item.narration])])
  useEffect(() => {
    let live = true
    const load = () => { void window.canvasApi.listVoiceConfigs().then(result => { if (!live) return; if (result.ok) { setConfigs(result.value); setConfigError('') } else setConfigError(result.error) }).catch(() => { if (live) setConfigError('无法读取语音配置，请检查设置。') }).finally(() => { if (live) setConfigsLoaded(true) }); setRefresh(value => value + 1) }
    load(); window.addEventListener('focus', load); return () => { live = false; window.removeEventListener('focus', load) }
  }, [])
  useEffect(() => {
    const serial = ++request.current
    if (!projectId) { setStatuses([]); return }
    setStatuses([]); setStatusError('')
    const timer = window.setTimeout(() => { void window.canvasApi.voiceStatuses(projectId, snapshot).then(result => { if (serial !== request.current) return; if (result.ok) setStatuses(result.value); else setStatusError(result.error) }).catch(() => { if (serial === request.current) setStatusError('无法读取配音状态，请重试。') }) }, 200)
    return () => window.clearTimeout(timer)
  // Only voice settings and narration affect validity; other canvas edits do not.
  }, [projectId, signature, refresh, refreshToken])
  useEffect(() => { setFailed({}); setError('') }, [projectId, signature])
  useEffect(() => () => { request.current++ }, [])
  useEffect(() => { const message = error || statusError || configError; if (message) showMessage(message, true) }, [error, statusError, configError, showMessage])
  const currentStatus = statuses.find(item => item.panelId === panel.id), status = currentStatus?.state
  const captionIssue = currentStatus?.state === 'ready' ? currentStatus.captionIssue : undefined
  useEffect(() => { if (captionIssue) showMessage('已有配音缺少字幕时间，请重新生成配音以同步字幕。', true) }, [captionIssue, showMessage])
  useEffect(() => { if (configsLoaded && !configError && voice.mode === 'cloud' && !configs.some(item => item.id === voice.configId)) showMessage('语音配置不可用，请在工程配音设置中重新选择。', true) }, [configsLoaded, configError, voice.mode, voice.configId, configs, showMessage])
  const canGenerate = !!projectId && !!revision && !disabled && !generating && (voice.mode === 'local' || (!!voice.configId && configs.some(item => item.id === voice.configId)))
  const generate = async (ids: string[]) => {
    if (!projectId || !revision || !canGenerate) return
    setError(''); setFailed({}); onBusy(true)
    const failures: Record<string, string> = {}
    try {
      for (const id of ids) {
        setGenerating(id)
        try { const result = await window.canvasApi.generateVoice(projectId, revision, id, dirty ? snapshot : undefined); if (!result.ok) failures[id] = result.error }
        catch { failures[id] = '生成失败，请检查语音服务后重试。' }
        setFailed({ ...failures }); setRefresh(value => value + 1)
      }
      if (Object.keys(failures).length) setError(mode === 'page' ? failures[panel.id] ?? '配音生成失败，请重试。' : `${Object.keys(failures).length} 张画布的配音生成失败，请切换画布查看并重试。`)
    } finally { setGenerating(null); onBusy(false); setRefresh(value => value + 1); onGenerated() }
  }
  const pending = data.panels.filter(item => item.narration.trim() && statuses.some(status => status.panelId === item.id && status.state !== 'ready'))
  if (mode === 'batch') return <section className="wb-canvas-voice" aria-label="批量配音">
    <Button size="sm" variant="outline" disabled={!canGenerate || !pending.length || !!statusError} onClick={() => void generate(pending.map(item => item.id))}>{generating ? '生成中…' : `生成待更新配音${pending.length ? `（${pending.length}）` : ''}`}</Button>

  </section>
  return <section className="wb-canvas-voice" aria-labelledby="canvas-voice-title">
    <div className="wb-voice-heading"><h2 id="canvas-voice-title">本页配音</h2><span role="status">{generating === panel.id ? '生成中…' : failed[panel.id] ? '生成失败' : status ? labels[status] : '正在检查…'}</span></div>

    <div className="wb-canvas-voice-actions"><Button size="sm" disabled={!canGenerate || !panel.narration.trim()} onClick={() => void generate([panel.id])}>{generating === panel.id ? '生成中…' : '生成配音'}</Button></div>

    {statusError && <Button type="button" size="sm" variant="outline" onClick={() => setRefresh(value => value + 1)}>重试读取状态</Button>}

  </section>
}
