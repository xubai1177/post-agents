import { defaultCanvasSubtitles, type CanvasProjectData } from '../../../shared/canvas-project'
import { Button } from '../components/ui/button'

type SubtitleSettings = CanvasProjectData['subtitles']
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export function CanvasSubtitleSettings({ value, onChange, showPreviewHint = false, disabled = false }: { value: SubtitleSettings; onChange: (value: SubtitleSettings) => void; showPreviewHint?: boolean; disabled?: boolean }) {
  return <section className="wb-subtitle-settings"><h3>字幕设置</h3><p>{showPreviewHint ? '应用于整个工程。画布显示当前页的字幕示例。' : '字幕样式应用于整个工程。'}</p><label className="wb-subtitle-switch"><input type="checkbox" checked={value.enabled} disabled={disabled} onChange={event => onChange({ ...value, enabled: event.target.checked })}/> 显示字幕</label><fieldset disabled={disabled || !value.enabled}>
    <Button type="button" variant="outline" size="sm" onClick={() => onChange({ ...value, ...defaultCanvasSubtitles, enabled: value.enabled, fontFamily: value.fontFamily })}>使用浅色字幕样式</Button>
    <label>文字大小（画布宽度 %）<input type="number" min="1.5" max="8" step="0.1" value={value.fontSize} onChange={event => { const n = event.currentTarget.valueAsNumber; if (Number.isFinite(n)) onChange({ ...value, fontSize: clamp(n, 1.5, 8) }) }}/></label>
    <label>文字颜色<input type="color" value={value.color} onChange={event => onChange({ ...value, color: event.target.value })}/></label>
    <label>背景颜色<input type="color" value={value.backgroundColor} onChange={event => onChange({ ...value, backgroundColor: event.target.value })}/></label>
    <label>背景不透明度（%）<input type="number" min="0" max="100" step="1" value={value.backgroundOpacity} onChange={event => { const n = event.currentTarget.valueAsNumber; if (Number.isFinite(n)) onChange({ ...value, backgroundOpacity: clamp(n, 0, 100) }) }}/></label>
    <label>距底部（画布高度 %）<input type="number" min="0" max="40" step="1" value={value.bottom} onChange={event => { const n = event.currentTarget.valueAsNumber; if (Number.isFinite(n)) onChange({ ...value, bottom: clamp(n, 0, 40) }) }}/></label>
  </fieldset></section>
}
