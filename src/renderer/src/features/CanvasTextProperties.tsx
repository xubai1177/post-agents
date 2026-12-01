import { useEffect, useState } from 'react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Italic, List, Strikethrough, Underline, WrapText } from 'lucide-react'
import { Textarea } from '../components/ui/textarea'
import { CanvasFontPicker } from './CanvasFontPicker'

export type TextStyle = {
  text: string; size: number; color: string; fontFamily?: string; fontWeight?: 'normal' | 'bold'; fontItalic?: boolean; underline?: boolean; strikethrough?: boolean; verticalText?: boolean; textAlign?: 'left' | 'center' | 'right' | 'justify' | 'distribute'; lineHeight?: number; letterSpacing?: number; listStyle?: 'none' | 'bullet' | 'number'; highlightColor?: string
}
import { fontName } from './canvas-font-names'

export function CanvasTextProperties({ value, update, checkpoint }: { value: TextStyle; update: (patch: Partial<TextStyle>, record?: boolean) => void; checkpoint: () => void }) {
  const [fonts, setFonts] = useState<string[]>([]), [fontStatus, setFontStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => { let active = true; void window.canvasApi.listFonts().then(result => { if (!active) return; if (result.ok) { setFonts(result.value); setFontStatus('ready') } else setFontStatus('failed') }).catch(() => { if (active) setFontStatus('failed') }); return () => { active = false } }, [])
  const buttons = [
    { label: '粗体', pressed: value.fontWeight === 'bold', icon: Bold, action: () => update({ fontWeight: value.fontWeight === 'bold' ? 'normal' : 'bold' }) },
    { label: '斜体', pressed: !!value.fontItalic, icon: Italic, action: () => update({ fontItalic: !value.fontItalic }) },
    { label: '下划线', pressed: !!value.underline, icon: Underline, action: () => update({ underline: !value.underline }) },
    { label: '删除线', pressed: !!value.strikethrough, icon: Strikethrough, action: () => update({ strikethrough: !value.strikethrough }) },
    { label: '竖排文字', pressed: !!value.verticalText, icon: WrapText, action: () => update({ verticalText: !value.verticalText }) }
  ]
  const alignments = [{ value: 'left', label: '左对齐', icon: AlignLeft }, { value: 'center', label: '居中对齐', icon: AlignCenter }, { value: 'right', label: '右对齐', icon: AlignRight }, { value: 'justify', label: '两端对齐', icon: AlignJustify }, { value: 'distribute', label: '分散对齐', icon: AlignJustify }] as const
  return <div className="wb-text-properties">
    <label htmlFor="canvas-text">文字内容</label><Textarea id="canvas-text" value={value.text} maxLength={120} onFocus={checkpoint} onChange={event => update({ text: event.target.value }, false)}/>
    <div className="wb-text-font-row"><CanvasFontPicker value={fontName(value.fontFamily)} fonts={fonts} status={fontStatus} sample={value.text} onChange={name => { if (name !== fontName(value.fontFamily)) update({ fontFamily: name }) }}/><label>字号<input type="number" min="12" max="300" value={value.size} onChange={event => { const n = event.currentTarget.valueAsNumber; if (Number.isFinite(n)) update({ size: Math.max(12, Math.min(300, n)) }) }}/></label></div>
    <div className="wb-text-actions" role="group" aria-label="文字格式">{buttons.map(({ label, pressed, icon: Icon, action }) => <button type="button" key={label} aria-label={label} title={label} aria-pressed={pressed} onClick={action}><Icon aria-hidden="true"/></button>)}</div>
    <div className="wb-text-actions" role="group" aria-label="文字对齐">{alignments.map(({ value: align, label, icon: Icon }) => <button type="button" key={align} aria-label={label} title={label} aria-pressed={(value.textAlign ?? 'left') === align} onClick={() => update({ textAlign: align })}><Icon aria-hidden="true"/>{align === 'distribute' && <span aria-hidden="true">⋯</span>}</button>)}</div>
    <div className="wb-canvas-fields"><label>行距<input type="number" min="1" max="3" step="0.05" value={value.lineHeight ?? 1.25} onChange={event => { const n = event.currentTarget.valueAsNumber; if (Number.isFinite(n)) update({ lineHeight: Math.max(1, Math.min(3, n)) }) }}/></label><label>字距<input type="number" min="-5" max="50" step="1" value={value.letterSpacing ?? 0} onChange={event => { const n = event.currentTarget.valueAsNumber; if (Number.isFinite(n)) update({ letterSpacing: Math.max(-5, Math.min(50, n)) }) }}/></label></div>
    <label className="wb-text-list"><List aria-hidden="true"/><span>列表</span><select aria-label="列表样式" value={value.listStyle ?? 'none'} onChange={event => update({ listStyle: event.target.value === 'bullet' ? 'bullet' : event.target.value === 'number' ? 'number' : 'none' })}><option value="none">无</option><option value="bullet">项目符号</option><option value="number">编号</option></select></label>
    <div className="wb-text-colors"><label>文字色<input type="color" value={value.color} onChange={event => update({ color: event.target.value })}/></label><label>重点标记<input type="color" value={value.highlightColor ?? '#fff09a'} onChange={event => update({ highlightColor: event.target.value })}/></label><button type="button" aria-pressed={!!value.highlightColor} onClick={() => update({ highlightColor: value.highlightColor ? undefined : '#fff09a' })}>{value.highlightColor ? '移除标记' : '添加标记'}</button></div>
  </div>
}
