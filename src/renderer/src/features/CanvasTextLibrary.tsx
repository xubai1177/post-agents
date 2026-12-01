import { useState, type CSSProperties } from 'react'
import type { TextStyle } from './CanvasTextProperties'

type Preset = { id: string; label: string; style: TextStyle }
type Group = { name: string; items: Preset[] }
const groups: Group[] = [
  { name: '清晰讲解', items: [
    { id: 'explain-title', label: '核心观点', style: { text: '核心观点', size: 60, color: '#202b3d', fontFamily: 'sans', fontWeight: 'bold' } },
    { id: 'explain-key', label: '重点标记', style: { text: '重点标记', size: 48, color: '#253d80', fontFamily: 'sans', fontWeight: 'bold', highlightColor: '#e4edff' } },
    { id: 'explain-note', label: '补充说明', style: { text: '补充说明', size: 36, color: '#4b5563', fontFamily: 'sans' } }
  ] },
  { name: '手绘笔记', items: [
    { id: 'note-hand', label: '灵感时刻', style: { text: '灵感时刻', size: 52, color: '#4e674d', fontFamily: 'hand', fontWeight: 'bold' } },
    { id: 'note-mark', label: '记住这个', style: { text: '记住这个', size: 46, color: '#493f2d', fontFamily: 'hand', highlightColor: '#fff09a' } },
    { id: 'note-underline', label: '划线重点', style: { text: '划线重点', size: 44, color: '#344b66', fontFamily: 'hand', underline: true } }
  ] },
  { name: '活力表达', items: [
    { id: 'vivid-pink', label: '马上开始', style: { text: '马上开始', size: 50, color: '#a52c50', fontFamily: 'sans', fontWeight: 'bold', highlightColor: '#ffe2ea' } },
    { id: 'vivid-orange', label: '值得关注', style: { text: '值得关注', size: 48, color: '#9a470f', fontFamily: 'sans', fontWeight: 'bold', highlightColor: '#ffebc7' } },
    { id: 'vivid-blue', label: '新的发现', style: { text: '新的发现', size: 48, color: '#204b9a', fontFamily: 'sans', fontWeight: 'bold', underline: true } }
  ] },
  { name: '知识卡片', items: [
    { id: 'knowledge-title', label: '知识要点', style: { text: '知识要点', size: 52, color: '#354073', fontFamily: 'serif', fontWeight: 'bold' } },
    { id: 'knowledge-quote', label: '一句话总结', style: { text: '一句话总结', size: 42, color: '#49556b', fontFamily: 'serif', fontItalic: true } },
    { id: 'knowledge-list', label: '条理清单', style: { text: '条理清单', size: 38, color: '#28565a', fontFamily: 'sans', listStyle: 'bullet' } }
  ] }
]
const shortcuts: Preset[] = [
  { id: 'title', label: '标题', style: { text: '大标题', size: 64, color: '#30343b', fontFamily: 'sans', fontWeight: 'bold' } },
  { id: 'subtitle', label: '副标题', style: { text: '小标题', size: 44, color: '#30343b', fontFamily: 'sans', fontWeight: 'bold' } },
  { id: 'body', label: '正文', style: { text: '正文', size: 32, color: '#30343b', fontFamily: 'sans', fontWeight: 'normal' } }
]
const all = [...shortcuts, ...groups.flatMap(group => group.items)]
const key = 'whiteboard.recent-text-presets'
function loadRecent(): string[] {
  try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && all.some(item => item.id === id)).slice(0, 6) : [] } catch { return [] }
}
function previewStyle(style: TextStyle): CSSProperties {
  return { color: style.color, fontFamily: style.fontFamily === 'hand' ? 'Kaiti SC, KaiTi, serif' : style.fontFamily === 'serif' ? 'Songti SC, SimSun, serif' : 'system-ui, sans-serif', fontWeight: style.fontWeight, fontStyle: style.fontItalic ? 'italic' : 'normal', textDecoration: style.underline ? 'underline' : undefined, backgroundColor: style.highlightColor }
}
export function CanvasTextLibrary({ disabled, onAdd }: { disabled: boolean; onAdd: (style: TextStyle) => void }) {
  const [recent, setRecent] = useState(loadRecent)
  const [expanded, setExpanded] = useState<string[]>([])
  const add = (preset: Preset) => {
    onAdd({ ...preset.style })
    const next = [preset.id, ...recent.filter(id => id !== preset.id)].slice(0, 6)
    setRecent(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Recent styles remain available for this session. */ }
  }
  const card = (preset: Preset) => <button type="button" key={preset.id} className="wb-text-style-card" disabled={disabled} aria-label={`添加${preset.label}文字样式`} onClick={() => add(preset)}><span className="wb-text-style-preview"><span style={previewStyle(preset.style)}>{preset.style.listStyle === 'bullet' ? '• ' : ''}{preset.style.text}</span></span><span className="wb-text-style-name">{preset.label}</span></button>
  return <div className="wb-text-library">
    <h3>添加文字</h3><div className="wb-text-shortcuts" aria-label="快捷添加文字">{shortcuts.map((preset, index) => <button type="button" key={preset.id} disabled={disabled} onClick={() => add(preset)} aria-label={`添加${preset.label}`}><strong aria-hidden="true">{['H₁', 'H₂', 'Aa'][index]}</strong><span>{preset.label}</span></button>)}</div>
    {recent.length > 0 && <section className="wb-text-theme"><div className="wb-text-theme-heading"><h3>最近使用</h3></div><div className="wb-text-style-grid">{recent.slice(0, 4).map(id => all.find(item => item.id === id)).filter((item): item is Preset => !!item).map(card)}</div></section>}
    {groups.map(group => { const isOpen = expanded.includes(group.name); return <section className="wb-text-theme" key={group.name}><div className="wb-text-theme-heading"><h3>{group.name}</h3><button type="button" aria-expanded={isOpen} onClick={() => setExpanded(old => isOpen ? old.filter(name => name !== group.name) : [...old, group.name])}>{isOpen ? '收起' : '查看全部'}</button></div><div className="wb-text-style-grid">{(isOpen ? group.items : group.items.slice(0, 2)).map(card)}</div></section> })}
  </div>
}
