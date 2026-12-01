import { useEffect, useState } from 'react'
import type { CanvasProjectData } from '../../../shared/canvas-project'
import type { VoiceConfig } from '../../../shared/whiteboard'
import { VoicePicker } from './VoicePicker'
import { useMessage } from '../components/MessageProvider'

type Props = { voice: CanvasProjectData['voice']; disabled: boolean; onChange: (voice: CanvasProjectData['voice']) => void }
export function CanvasProjectVoiceSettings({ voice, disabled, onChange }: Props) {
  const showMessage = useMessage()
  const [configs, setConfigs] = useState<VoiceConfig[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  useEffect(() => {
    let live = true
    const load = () => { void window.canvasApi.listVoiceConfigs().then(result => { if (!live) return; if (result.ok) { setConfigs(result.value); setError('') } else setError(result.error) }).catch(() => { if (live) setError('无法读取语音配置，请检查设置。') }).finally(() => { if (live) setLoading(false) }) }
    load(); window.addEventListener('focus', load); return () => { live = false; window.removeEventListener('focus', load) }
  }, [])
  const missing = voice.mode === 'cloud' && !configs.some(item => item.id === voice.configId)
  useEffect(() => { if (voice.mode === 'cloud' && (error || (missing && !loading))) showMessage(error || '语音配置不可用，请重新选择。', true) }, [voice.mode, error, missing, loading, showMessage])
  return <section className="wb-project-voice-settings" aria-labelledby="project-voice-title">
    <h3 id="project-voice-title">工程配音</h3><p>配音方式和语速应用于整个工程。修改后，已生成的配音需要更新。</p>
    <label htmlFor="project-voice-provider">配音方式</label><select id="project-voice-provider" disabled={disabled} value={voice.mode === 'local' ? 'local' : voice.configId} onChange={event => onChange({ ...voice, mode: event.target.value === 'local' ? 'local' : 'cloud', configId: event.target.value === 'local' ? '' : event.target.value })}><option value="local">macOS 系统语音</option>{missing && <option value={voice.configId}>{loading ? '正在读取配置…' : '配置不可用'}</option>}{configs.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
    {voice.mode === 'cloud' && <VoicePicker messageOnly value={voice.speaker} onChange={speaker => onChange({ ...voice, speaker })} configId={voice.configId} speed={voice.speed} disabled={disabled || !!error} preview={window.canvasApi.previewCloudVoice}/>}
    <label htmlFor="project-voice-speed">语速</label><select id="project-voice-speed" value={voice.speed} disabled={disabled} onChange={event => onChange({ ...voice, speed: Number(event.target.value) })}><option value={0.8}>较慢</option><option value={1}>标准</option><option value={1.2}>较快</option><option value={1.4}>快速</option></select>
    <p>{voice.mode === 'local' ? '使用 macOS 当前系统语音。' : '云端配音和试听可能产生用量。'}</p>

  </section>
}
