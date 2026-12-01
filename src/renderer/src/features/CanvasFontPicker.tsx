import { useMemo, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { Popover } from 'radix-ui'
import { fontRenderName } from './canvas-font-names'
import { freeCanvasFonts } from './canvas-free-fonts'

export function CanvasFontPicker({ value, fonts, status, sample, onChange }: { value: string; fonts: string[]; status: 'loading' | 'ready' | 'failed'; sample: string; onChange: (name: string) => void }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState('')
  const freeResults = useMemo(() => freeCanvasFonts.filter(font => `${font.name} ${font.label} ${font.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [query])
  const results = useMemo(() => fonts.filter(name => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [fonts, query])
  const select = (name: string) => { onChange(name); setOpen(false); setQuery('') }
  const currentLabel = freeCanvasFonts.find(font => font.name === value)?.label ?? value
  const example = sample.replace(/\s+/g, ' ').trim().slice(0, 16) || '中文字体 Aa 123'
  return <div className="wb-font-picker"><span id="canvas-font-label">字体</span><Popover.Root open={open} onOpenChange={setOpen}><Popover.Trigger asChild><button type="button" className="wb-font-trigger" aria-labelledby="canvas-font-label canvas-font-value"><span id="canvas-font-value" style={{ fontFamily: `${JSON.stringify(fontRenderName(value))}, serif` }}>{currentLabel}</span><ChevronDown aria-hidden="true"/></button></Popover.Trigger><Popover.Portal><Popover.Content className="wb-font-popover" sideOffset={5} align="start" collisionPadding={12}>
    <label className="wb-font-search"><Search aria-hidden="true"/><span className="sr-only">搜索本机字体</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索或输入字体名称…" maxLength={100} onKeyDown={event => { if (event.key === 'Enter' && query.trim()) { event.preventDefault(); select(freeResults.find(font => font.name.toLocaleLowerCase() === query.trim().toLocaleLowerCase() || font.label === query.trim())?.name ?? results.find(name => name.toLocaleLowerCase() === query.trim().toLocaleLowerCase()) ?? query.trim()) } }}/></label>
    <p className="wb-font-help">{status === 'loading' ? '正在读取本机字体…' : status === 'failed' ? '无法读取字体列表，可输入字体名称后按回车。' : '部分字体不含中文字形，系统会自动替换。'}</p>
    <div className="wb-font-results" aria-label="字体列表">{freeResults.length > 0 && <section aria-label="免费内置字体"><h3>免费内置字体</h3>{freeResults.map(font => <button key={font.name} type="button" aria-pressed={font.name === value} onClick={() => select(font.name)}><span className="wb-font-result-name" style={{ fontFamily: `${JSON.stringify(font.name)}, serif` }}>{font.label}</span><span className="wb-font-result-sample" aria-hidden="true" style={{ fontFamily: `${JSON.stringify(font.name)}, serif` }}>{example}</span>{font.name === value && <Check aria-hidden="true"/>}</button>)}</section>}{results.length > 0 && <section aria-label="本机字体"><h3>本机字体</h3>{results.map(name => <button key={name} type="button" aria-pressed={name === value} onClick={() => select(name)}><span className="wb-font-result-name" style={{ fontFamily: `${JSON.stringify(fontRenderName(name))}, serif` }}>{name}</span><span className="wb-font-result-sample" aria-hidden="true" style={{ fontFamily: `${JSON.stringify(fontRenderName(name))}, serif` }}>{example}</span>{name === value && <Check aria-hidden="true"/>}</button>)}</section>}{status === 'ready' && results.length === 0 && freeResults.length === 0 && <p>没有匹配的字体。输入完整名称后按回车可尝试应用。</p>}</div>
    <Popover.Arrow className="wb-font-arrow"/>
  </Popover.Content></Popover.Portal></Popover.Root></div>
}
