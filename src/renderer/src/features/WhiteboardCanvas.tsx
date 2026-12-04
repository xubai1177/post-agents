import { CanvasProjectCard, CanvasProjectThumbnail } from './CanvasProjectCard'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../components/ui/alert-dialog'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus, Copy, ArrowLeft, ChevronRight, ChevronLeft, ChevronUp, ChevronDown, MoreHorizontal, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Play, Trash2, Type, Sparkles, Undo2, Redo2, Shapes, Image as ImageIcon, Palette, FolderHeart, Settings2, Save, Download, X, LoaderCircle, RefreshCw, Eye, EyeOff, LayoutTemplate } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu'
import { Button } from '../components/ui/button'
import { useMessage } from '../components/MessageProvider'
import { Textarea } from '../components/ui/textarea'
import { Switch } from '../components/ui/switch'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip'
import { defaultCanvasSubtitles, type CanvasProjectData, type CanvasProjectSummary } from '../../../shared/canvas-project'
import { canvasImageLayoutCell, canvasImageLayoutTemplates } from '../../../shared/canvas-image-layout'
import { lightWoodImage } from '../../../shared/wood-background'
import { defaultWhiteboardGenerationConfig, upgradeDefaultWhiteboardGenerationConfig, type WhiteboardGenerationConfig } from '../../../shared/whiteboard-generation'
import { splitNarration } from '../../../shared/whiteboard-narration'
import { canvasItemVisible } from '../../../shared/canvas-timeline'
import { drawCaption } from './canvas-subtitles'
import type { CanvasAsset, CanvasImageUsage } from '../../../shared/whiteboard'
import './whiteboard-canvas.css'
import './canvas-free-fonts.css'
import { loadCanvasFonts, subtitleFont } from './canvas-free-fonts'
import { Leafer, Canvas as LeaferCanvas } from 'leafer-ui'
import { createCanvasFingerprint } from './canvas-fingerprint'
import { canvasDragBounds } from './canvas-drag'
import { CanvasPlaybackDialog } from './CanvasPlaybackDialog'
import { CanvasVoicePanel } from './CanvasVoicePanel'
import { CanvasProjectVoiceSettings } from './CanvasProjectVoiceSettings'
import { CanvasSubtitleSettings } from './CanvasSubtitleSettings'
import { CanvasTextProperties, type TextStyle } from './CanvasTextProperties'
import { fontRenderName } from './canvas-font-names'
import { CanvasTimelineEditor } from './CanvasTimelineEditor'
import { CanvasGenerationProgress, CanvasProjectProgress } from './CanvasGenerationProgress'
import { CanvasGenerationResult } from './CanvasGenerationResult'
import { latestCanvasGenerationTopic } from './canvas-generation-topic'
import { CanvasTextLibrary } from './CanvasTextLibrary'
import { CanvasPanelSplitter, useCanvasPanelSize } from './canvas-panel-size'
import { WhiteboardBuiltinPicker } from './WhiteboardBuiltinPicker'
import { WhiteboardBackgroundPanel, WhiteboardBackgroundProperties } from './WhiteboardBackgroundPanel'
import { defaultBackground, drawBackground, coverRect, createBackgroundTile, type CanvasBackground } from './whiteboard-background'
import { drawBuiltin, findBuiltin } from './whiteboard-builtin-draw'
import { canvasTimeline, moveCanvasDrawOrder, reorderCanvasDrawOrder, moveCanvasLayer, penTravelProgress, timelineForCanvas, sameCanvasPreviewFrame, type CanvasPreviewFrame, type CanvasTiming } from './whiteboard-canvas-timeline'
import { canvasProjectListError } from './canvas-project-errors'
import { canvasProjectFromRoute, canvasProjectRoute } from './canvas-routes'

type Kind = 'text' | 'line' | 'arrow' | 'rect' | 'circle' | 'image' | 'vector'
type Pen = 'pencil' | 'marker' | 'fountain' | 'none'
interface Item extends TextStyle { id: string; kind: Kind; x: number; y: number; w: number; h: number; lineWidth: number; image?: string; pendingDescription?: string; builtinId?: string; duration: number; drawOrder?: number; wait?: number; decoration?: string; cueOffset?: number; cueGroup?: string; points?: [number, number][]; strokeStyle?: 'solid' | 'dashed'; fillColor?: string; fillStyle?: 'solid' | 'hachure'; opacity?: number; hidden?: boolean; hideAt?: number; rounded?: boolean; textEmphasis?: 'highlight' | 'circle' | 'underline'; fitText?: boolean }
interface CanvasPanel { id: string; name: string; items: Item[]; background: CanvasBackground; narration: string; cueNarration?: string; pendingStickers?: string[]; holdSeconds: number; ratio: 'landscape' | 'vertical'; history: CanvasHistory[]; future: CanvasHistory[] }
type CanvasHistory = { items: Item[]; background: CanvasBackground; holdSeconds: number }
interface Generated { name: string; model: string; status: string; usage: CanvasImageUsage | null }
const clamp = (n: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, n))
const smooth = (n: number): number => { const p = clamp(n); return p * p * (3 - 2 * p) }
const kinds: Record<Kind, string> = { text: '文字', line: '直线', arrow: '箭头', rect: '矩形', circle: '圆形', image: '图片', vector: '手绘素材' }
function createItem(kind: Kind, image?: string): Item { return { id: crypto.randomUUID(), kind, x: .2, y: .22, w: kind === 'text' ? .44 : .26, h: kind === 'text' ? .18 : kind === 'vector' ? .34 : .24, color: '#30343b', lineWidth: 3, size: 44, text: '输入文字', image: kind === 'image' ? image : undefined, builtinId: kind === 'vector' ? image : undefined, duration: kind === 'vector' ? 4 : 2 } }
function totalTime(items: Item[]): number { return canvasTimeline(items.filter(item => !item.hidden)).at(-1)?.end ?? 0 }
function drawPen(ctx: CanvasRenderingContext2D, x: number, y: number, pen: Pen): void {
  if (pen === 'none') return
  ctx.save(); ctx.translate(x, y); ctx.rotate(.38); ctx.lineWidth = 1.5; ctx.strokeStyle = '#30343b'
  ctx.fillStyle = pen === 'pencil' ? '#edbd60' : pen === 'marker' ? '#7685b3' : '#42475c'
  ctx.beginPath(); ctx.roundRect(-6, -69, 12, 55, 3); ctx.fill(); ctx.stroke()
  ctx.fillStyle = pen === 'pencil' ? '#efd4ad' : '#d9dce5'; ctx.beginPath(); ctx.moveTo(-6, -14); ctx.lineTo(0, 0); ctx.lineTo(6, -14); ctx.closePath(); ctx.fill(); ctx.stroke()
  ctx.fillStyle = '#30343b'; ctx.beginPath(); ctx.moveTo(-1.8, -4); ctx.lineTo(0, 0); ctx.lineTo(1.8, -4); ctx.closePath(); ctx.fill(); ctx.restore()
}
function fillShape(ctx: CanvasRenderingContext2D, item: Item, x: number, y: number, w: number, h: number): void {
  if (!item.fillColor) return
  ctx.save(); ctx.fillStyle = item.fillColor; ctx.strokeStyle = item.fillColor
  if (item.fillStyle !== 'hachure') ctx.fill()
  else { ctx.clip(); ctx.lineWidth = Math.max(1, item.lineWidth / 2); ctx.beginPath(); for (let offset = -h; offset < w; offset += 10) { ctx.moveTo(x + offset, y + h); ctx.lineTo(x + offset + h, y) }; ctx.stroke() }
  ctx.restore()
}
function drawItem(ctx: CanvasRenderingContext2D, item: Item, progress: number, images: Map<string, HTMLImageElement>, size: { width: number; height: number } = ctx.canvas): { x: number; y: number } {
  const { width, height } = size, x = item.x * width, y = item.y * height, w = item.w * width, h = item.h * height
  const p = smooth(progress); ctx.save(); ctx.globalAlpha = item.opacity ?? 1; ctx.lineWidth = item.lineWidth * width / 1280; ctx.strokeStyle = item.color; ctx.fillStyle = item.color; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  let tip = { x: x + w * p, y: y + h * .5 }
  if (item.kind === 'vector') {
    const asset = findBuiltin(item.builtinId)
    if (asset) {
      const side = Math.min(w, h), left = x + (w - side) / 2, top = y + (h - side) / 2
      ctx.save(); ctx.translate(left, top); ctx.scale(side / 128, side / 128)
      const point = drawBuiltin(ctx, asset, p); ctx.restore()
      tip = { x: left + point.x * side / 128, y: top + point.y * side / 128 }
    }
  } else if (item.kind === 'image') {
    const img = item.image ? images.get(item.image) : undefined
    if (img?.complete && img.naturalWidth) { const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight), iw = img.naturalWidth * scale, ih = img.naturalHeight * scale; ctx.save(); ctx.beginPath(); ctx.rect(x, y, w * p, h); ctx.clip(); ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih); ctx.restore() }
    if ((!item.image && item.pendingDescription) || item.image?.startsWith('asset:')) { ctx.save(); ctx.strokeStyle = '#9ca3af'; ctx.setLineDash([8, 6]); ctx.strokeRect(x, y, w, h); ctx.setLineDash([]); ctx.fillStyle = '#4b5563'; ctx.font = `${Math.max(12, Math.min(24, w / 8))}px sans-serif`; ctx.fillText(item.image ? '图片缺失' : '图片待生成', x + 8, y + Math.min(h / 2, 30)); ctx.restore() }; tip = { x: x + w * p, y: y + h * (.5 + .24 * Math.sin(p * Math.PI * 5)) }
  } else if (item.kind === 'text') {
    let size = item.size * width / 1280
    const lineHeight = item.lineHeight ?? 1.25, spacing = (item.letterSpacing ?? 0) * width / 1280
    if (item.decoration) { ctx.save(); ctx.strokeStyle = item.decoration; ctx.lineWidth = 5 * width / 1280; ctx.beginPath(); ctx.moveTo(x, y + h * .7); ctx.lineTo(x + w * .75 * p, y + h * .7); ctx.stroke(); ctx.restore() }
    ctx.textBaseline = 'top'
    const paragraphs = item.text.split('\n')
    const content = paragraphs.map((paragraph, index) => `${item.listStyle === 'bullet' ? '• ' : item.listStyle === 'number' ? `${index + 1}. ` : ''}${paragraph}`).join('\n')
    const chars = Array.from(content), vertical = !!item.verticalText, limit = vertical ? h : w
    const fit = item.fitText && !vertical
    const wrapWidth = fit ? limit * .9 : limit
    const measureLines = () => {
      ctx.font = `${item.fontItalic ? 'italic' : 'normal'} ${item.fontWeight ?? 'normal'} ${size}px ${JSON.stringify(fontRenderName(item.fontFamily))}, serif`
      const lines: { chars: { char: string; width: number; index: number }[]; wrapped: boolean }[] = [{ chars: [], wrapped: false }]
      let lineWidth = 0
      const measured = new Map<string, number>()
      chars.forEach((char, index) => {
        if (char === '\n') { lines.push({ chars: [], wrapped: false }); lineWidth = 0; return }
        const cw = measured.get(char) ?? (vertical ? size : ctx.measureText(char).width)
        measured.set(char, cw)
        let line = lines[lines.length - 1]
        if (line.chars.length && lineWidth + spacing + cw > wrapWidth) {
          line.wrapped = true; line = { chars: [], wrapped: false }; lines.push(line); lineWidth = 0
        }
        lineWidth += (line.chars.length ? spacing : 0) + cw
        line.chars.push({ char, width: cw, index })
      })
      return lines
    }
    let lines = measureLines()
    const blockHeight = () => size * (1 + (lines.length - 1) * lineHeight)
    if (fit) while (blockHeight() > h * .93 && size > 1) {
      size = Math.max(1, size * .92)
      lines = measureLines()
    }
    const top = y + (fit ? Math.max(0, (h - blockHeight()) / 2) : 0)
    for (const [lineIndex, line] of lines.entries()) {
      const cross = lineIndex * size * lineHeight; if (cross + size > (vertical ? w : h)) break
      const length = line.chars.reduce((sum, part) => sum + part.width, 0) + Math.max(0, line.chars.length - 1) * spacing
      const align = item.textAlign ?? 'left', distribute = align === 'distribute' || (align === 'justify' && line.wrapped)
      const extra = distribute && line.chars.length > 1 ? Math.max(0, limit - length) / (line.chars.length - 1) : 0
      let pos = align === 'center' ? Math.max(0, (limit - length) / 2) : align === 'right' ? Math.max(0, limit - length) : 0
      const first = line.chars[0], last = line.chars.at(-1)
      if (!vertical && first && last && item.textEmphasis && length > 0) {
        const left = x + pos, baseline = top + cross
        const shown = clamp((p * chars.length - first.index) / (last.index - first.index + 1))
        const span = extra > 0 ? limit : length
        ctx.save()
        ctx.lineWidth = Math.max(1.5, size * .045)
        if (item.textEmphasis === 'highlight') {
          ctx.fillStyle = '#ffe08a'
          ctx.fillRect(left - size * .05, baseline + size * .45, (span + size * .1) * shown, size * .54)
        } else if (item.textEmphasis === 'circle' && shown >= 1) {
          ctx.beginPath()
          ctx.ellipse(left + span / 2, baseline + size * .58, span * .56 + size * .18, size * .78, 0, 0, 2 * Math.PI)
          ctx.stroke()
        } else if (item.textEmphasis === 'underline' && shown > 0) {
          ctx.beginPath()
          ctx.moveTo(left, baseline + size * 1.12)
          ctx.lineTo(left + span * shown, baseline + size * 1.12)
          ctx.stroke()
        }
        ctx.restore()
      }
      for (const { char, width: cw, index } of line.chars) {
        const cx = vertical ? x + w - cross - size : x + pos, cy = vertical ? y + pos : top + cross
        const q = clamp(p * chars.length - index), rows = /[，。！？；、,.!?;]/.test(char) ? 1 : /[A-Za-z0-9]/.test(char) ? 2 : 3, step = q * rows, row = Math.min(rows - 1, Math.floor(step)), fraction = q >= 1 ? 1 : smooth(step - row), forward = row % 2 === 0, band = size * 1.25 / rows
        if (q > 0) {
          ctx.save(); ctx.beginPath(); if (row > 0) ctx.rect(cx, cy, cw, band * row); ctx.rect(forward ? cx : cx + cw * (1-fraction), cy + band * row, cw * fraction, band); ctx.clip()
          if (item.highlightColor) { ctx.fillStyle = item.highlightColor; ctx.fillRect(cx, cy, cw, size * 1.1); ctx.fillStyle = item.color }
          ctx.fillText(char, cx, cy)
          if (item.underline || item.strikethrough) { ctx.strokeStyle = item.color; ctx.lineWidth = Math.max(1, size / 18); ctx.beginPath(); if (item.underline) { if (vertical) { ctx.moveTo(cx + size * .95, cy); ctx.lineTo(cx + size * .95, cy + cw) } else { ctx.moveTo(cx, cy + size * 1.05); ctx.lineTo(cx + cw, cy + size * 1.05) } }; if (item.strikethrough) { if (vertical) { ctx.moveTo(cx + size * .5, cy); ctx.lineTo(cx + size * .5, cy + cw) } else { ctx.moveTo(cx, cy + size * .55); ctx.lineTo(cx + cw, cy + size * .55) } }; ctx.stroke() }
          ctx.restore(); tip = { x: cx + cw * (forward ? fraction : 1-fraction), y: cy + band * (row+.6) }
        }
        pos += cw + spacing + extra
      }
    }
  } else if (item.kind === 'line' || item.kind === 'arrow') {
    const points = (item.points ?? [[0, .5], [1, .5]]).map(([px, py]) => ({ x: x + px * w, y: y + py * h }))
    const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y))
    const length = lengths.reduce((sum, value) => sum + value, 0); let remaining = length * p
    ctx.setLineDash(item.strokeStyle === 'dashed' ? [10 * width / 1280, 8 * width / 1280] : [])
    ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); tip = points[0]
    for (let index = 0; index < lengths.length; index++) { const segment = lengths[index], from = points[index], to = points[index + 1], fraction = segment ? Math.min(1, remaining / segment) : 1; tip = { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction }; ctx.lineTo(tip.x, tip.y); remaining -= Math.min(remaining, segment); if (fraction < 1) break }
    ctx.stroke(); ctx.setLineDash([])
    if (item.kind === 'arrow' && p > .8 && length > 0) { const end = points[points.length - 1], before = [...points].reverse().find(point => Math.hypot(end.x - point.x, end.y - point.y) > .01); if (before) { const angle = Math.atan2(end.y - before.y, end.x - before.x), head = Math.min(22 * width / 1280, length * .3) * (p - .8) / .2; ctx.beginPath(); ctx.moveTo(end.x - head * Math.cos(angle - .55), end.y - head * Math.sin(angle - .55)); ctx.lineTo(end.x, end.y); ctx.lineTo(end.x - head * Math.cos(angle + .55), end.y - head * Math.sin(angle + .55)); ctx.stroke() } }
  } else if (item.kind === 'rect' && item.rounded && p >= 1) {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(w, h) * .08); ctx.stroke(); fillShape(ctx, item, x, y, w, h); tip = { x, y }
  } else if (item.kind === 'rect') {
    const pts = [[x, y], [x+w, y], [x+w, y+h], [x, y+h], [x, y]], step = p * 4, whole = Math.floor(step); ctx.beginPath(); ctx.moveTo(x, y); for (let i = 0; i < Math.min(whole, 4); i++) ctx.lineTo(pts[i+1][0], pts[i+1][1]); if (whole < 4) { const q = step - whole, a = pts[whole], b = pts[whole+1]; tip = { x: a[0]+(b[0]-a[0])*q, y: a[1]+(b[1]-a[1])*q }; ctx.lineTo(tip.x, tip.y) }; ctx.stroke(); if (p >= 1) fillShape(ctx, item, x, y, w, h); if (p >= 1) tip = { x, y }
  } else { const angle = -Math.PI / 2 + 2 * Math.PI * p; ctx.beginPath(); ctx.ellipse(x+w/2, y+h/2, w/2, h/2, 0, -Math.PI/2, angle); ctx.stroke(); if (p >= 1) fillShape(ctx, item, x, y, w, h); tip = { x: x+w/2+Math.cos(angle)*w/2, y: y+h/2+Math.sin(angle)*h/2 } }
  ctx.restore(); return tip
}
function drawSelection(ctx: CanvasRenderingContext2D, item: Item, width: number, height: number): void {
  ctx.save(); ctx.strokeStyle = '#5968d9'; ctx.lineWidth = 2; ctx.setLineDash([7, 4]); ctx.strokeRect(item.x * width, item.y * height, item.w * width, item.h * height); ctx.setLineDash([]); ctx.fillStyle = '#fff'; ctx.fillRect((item.x + item.w) * width - 5, (item.y + item.h) * height - 5, 10, 10); ctx.strokeRect((item.x + item.w) * width - 5, (item.y + item.h) * height - 5, 10, 10); ctx.restore()
}
export function paint(canvas: HTMLCanvasElement, items: Item[], images: Map<string, HTMLImageElement>, selected: string | null, time: number | null, pen: Pen, background: CanvasBackground, schedule?: readonly { item: { id: string }; start: number; end: number; previousEnd: number }[]): void {
  const ctx = canvas.getContext('2d'); if (!ctx) return
  const { width, height } = canvas; ctx.clearRect(0, 0, width, height); drawBackground(ctx, background, images)
  const timeline = time === null ? [] : timelineForCanvas(items, schedule), timingById = new Map(timeline.map(entry => [entry.item.id, entry]))
  let penTip: { x: number; y: number } | null = null
  for (const item of items) {
    if (!canvasItemVisible(item, time)) continue
    const timing = timingById.get(item.id)!
    const progress = time === null ? 1 : clamp((time - timing.start) / (timing.end - timing.start))
    if (time === null || progress > 0 || (time >= timing.start && time < timing.end)) {
      const tip = drawItem(ctx, item, progress, images)
      if (time !== null && time >= timing.start && time < timing.end) penTip = tip
    }
  }
  if (time === null && selected) { const item = items.find(value => value.id === selected && !value.hidden); if (item) drawSelection(ctx, item, width, height) }
  if (time !== null && !penTip) {
    const nextIndex = timeline.findIndex(entry => time < entry.start && (entry.item.hideAt === undefined || time < entry.item.hideAt))
    if (nextIndex >= 0) {
      const next = timeline[nextIndex], previous = timeline[nextIndex - 1]
      // Clip all pixels while asking the existing renderer for its exact start and end points.
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, 0, 0); ctx.clip()
      const target = drawItem(ctx, next.item, .000001, images)
      const origin = previous ? drawItem(ctx, previous.item, 1, images) : { x: target.x + 35 * width / 1280, y: target.y - 35 * height / 720 }
      ctx.restore()
      const q = smooth(penTravelProgress(time, next.previousEnd, next.start))
      penTip = { x: origin.x + (target.x - origin.x) * q, y: origin.y + (target.y - origin.y) * q }
    }
  }
  if (penTip && time !== null) drawPen(ctx, penTip.x, penTip.y, pen)
}

// The editor keeps stable Leafer nodes; each node reuses the existing drawing code so
// static editing and the animation renderer share exactly the same artwork.
export class LeaferCanvasRenderer {
  private readonly view = document.createElement('canvas')
  private readonly stage: Leafer
  private readonly background: LeaferCanvas
  private readonly nodes = new Map<string, { node: LeaferCanvas; key: string }>()
  private readonly fingerprint = createCanvasFingerprint()
  private backgroundKey = ''
  private generation = 0
  private order = ''
  constructor(readonly width: number, readonly height: number, onReady: () => void) {
    this.stage = new Leafer({ view: this.view, width, height, pixelRatio: 1, type: 'draw' })
    this.background = new LeaferCanvas({ width, height, pixelRatio: 1 })
    this.stage.add(this.background)
    this.stage.waitViewReady(onReady)
  }
  invalidate(): void { this.generation++ }
  render(target: HTMLCanvasElement, items: Item[], images: Map<string, HTMLImageElement>, background: CanvasBackground, selected: string | null): boolean {
    if (!this.stage.viewReady) return false
    items = items.filter(item => !item.hidden)
    // Bound offscreen bitmap memory for projects with many large elements.
    const pixels = items.reduce((total, item) => { const pad = Math.ceil(Math.max(32, item.kind === 'text' ? item.size * this.width / 1280 : item.lineWidth * this.width / 1280 * 2)); return total + Math.ceil(item.w * this.width + pad * 2) * Math.ceil(item.h * this.height + pad * 2) }, 0)
    if (pixels > 16_000_000) { for (const entry of this.nodes.values()) this.stage.remove(entry.node, true); this.nodes.clear(); this.order = ''; return false }
    const backgroundKey = this.fingerprint([background, this.generation])
    if (this.backgroundKey !== backgroundKey) {
      const view = this.background.canvas?.view
      if (!(view instanceof HTMLCanvasElement)) return false
      const ctx = view.getContext('2d'); if (!ctx) return false
      ctx.clearRect(0, 0, this.width, this.height); drawBackground(ctx, background, images); this.background.paint(); this.backgroundKey = backgroundKey
    }
    const ids = new Set(items.map(item => item.id))
    for (const [id, entry] of this.nodes) if (!ids.has(id)) { this.stage.remove(entry.node, true); this.nodes.delete(id) }
    for (const item of items) {
      const pad = Math.ceil(Math.max(32, item.kind === 'text' ? item.size * this.width / 1280 : item.lineWidth * this.width / 1280 * 2))
      const x = item.x * this.width, y = item.y * this.height
      const width = Math.ceil(item.w * this.width + pad * 2), height = Math.ceil(item.h * this.height + pad * 2)
      const { x: _x, y: _y, ...appearance } = item
      const key = this.fingerprint([appearance, x - Math.floor(x), y - Math.floor(y), this.width, this.height, this.generation])
      let entry = this.nodes.get(item.id)
      if (!entry) { const node = new LeaferCanvas({ width, height, pixelRatio: 1 }); entry = { node, key: '' }; this.nodes.set(item.id, entry); this.stage.add(node) }
      const node = entry.node
      node.set({ x: Math.floor(x) - pad, y: Math.floor(y) - pad, width, height })
      if (entry.key !== key) {
        const view = node.canvas?.view
        if (!(view instanceof HTMLCanvasElement)) return false
        const ctx = view.getContext('2d'); if (!ctx) return false
        ctx.clearRect(0, 0, view.width, view.height); ctx.save(); ctx.translate(pad - Math.floor(x), pad - Math.floor(y))
        drawItem(ctx, item, 1, images, { width: this.width, height: this.height }); ctx.restore(); node.paint(); entry.key = key
      }
    }
    const order = JSON.stringify(items.map(item => item.id))
    if (this.order !== order) { for (const item of items) this.stage.add(this.nodes.get(item.id)!.node); this.order = order }
    this.stage.forceRender(undefined, true)
    const ctx = target.getContext('2d'); if (!ctx) return false
    ctx.clearRect(0, 0, this.width, this.height); ctx.drawImage(this.view, 0, 0)
    const item = items.find(value => value.id === selected)
    if (item) drawSelection(ctx, item, this.width, this.height)
    return true
  }
  destroy(): void { this.stage.destroy(true) }
}

function CanvasThumbnail({ items, background, ratio, images, imageVersion }: { items: Item[]; background: CanvasBackground; ratio: 'landscape' | 'vertical'; images: Map<string, HTMLImageElement>; imageVersion: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { let active = true; const draw = () => { if (active && ref.current) paint(ref.current, items, images, null, null, 'none', background) }; draw(); void loadCanvasFonts(items).then(draw).catch(error => console.error('画布字体加载失败', error)); return () => { active = false } }, [items, background, ratio, images, imageVersion])
  return <span className="wb-canvas-thumbnail"><canvas ref={ref} width={ratio === 'vertical' ? 144 : 256} height={ratio === 'vertical' ? 256 : 144} aria-hidden="true"/></span>
}

export function WhiteboardCanvas({ onBack, onBusy }: { onBack: () => Promise<void>; onBusy: (busy: boolean) => void }) {
  const showMessage = useMessage()
  const [deleteProject, setDeleteProject] = useState<CanvasProjectSummary | null>(null)
  const [projectActionBusy, setProjectActionBusy] = useState(false)
  const initialProject = useRef(canvasProjectFromRoute(window.location.hash))
  const restoreStarted = useRef(false)
  const [restoring, setRestoring] = useState(() => initialProject.current !== null)
  const [subtitles, setSubtitles] = useState<CanvasProjectData['subtitles']>(defaultCanvasSubtitles)
  const [voice, setVoice] = useState<CanvasProjectData['voice']>({ mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 })
  const [panels, setPanels] = useState<CanvasPanel[]>(() => [{ id: crypto.randomUUID(), name: '画布 1', items: [], background: defaultBackground, narration: '', holdSeconds: 2, ratio: 'landscape', history: [], future: [] }])
  const [activePanel, setActivePanel] = useState(0)
  const [confirmDeletePanel, setConfirmDeletePanel] = useState(false)
  const [playbackScope, setPlaybackScope] = useState<'current' | 'all' | null>(null)
  const [launchExport, setLaunchExport] = useState(false)
  const [rightTab, setRightTab] = useState<'properties' | 'narration' | 'subtitles'>('properties')
  const [materialWidth, setMaterialWidth] = useCanvasPanelSize('materials-width', 248, 160, 420)
  const [inspectorWidth, setInspectorWidth] = useCanvasPanelSize('inspector-width', 248, 160, 420)
  const [layerShare, setLayerShare] = useCanvasPanelSize('layers-share', 40, 20, 70)
  const [materialsOpen, setMaterialsOpen] = useState(() => !window.matchMedia('(max-width: 900px)').matches)
  const [propertiesOpen, setPropertiesOpen] = useState(() => !window.matchMedia('(max-width: 900px)').matches)
  const timelineFrame = useRef<CanvasPreviewFrame | null>(null), repaintFrame = useRef<() => void>(() => {})
  const [resolvedTiming, setResolvedTiming] = useState<{ panelId: string; entries: CanvasTiming<Item>[] } | null>(null)
  const onTimelineTiming = useCallback((panelId: string, entries: CanvasTiming<Item>[]) => { setResolvedTiming({ panelId, entries }) }, [])
  const [voiceRefresh, setVoiceRefresh] = useState(0), [timelineReset, setTimelineReset] = useState(0)
  const activePanelId = useRef(panels[activePanel].id)
  activePanelId.current = panels[activePanel].id
  const onTimelineFrame = useCallback((panelId: string, time: number | null, caption: string, timing?: CanvasPreviewFrame['timing']) => {
    if (panelId !== activePanelId.current) return
    const next = time === null ? null : { panelId, time, caption, timing }
    if (sameCanvasPreviewFrame(timelineFrame.current, next)) return
    timelineFrame.current = next
    repaintFrame.current()
  }, [])
  useEffect(() => { const media = window.matchMedia('(max-width: 900px)'); const collapse = (event: MediaQueryListEvent) => { if (event.matches) { setMaterialsOpen(false); setPropertiesOpen(false) } }; media.addEventListener('change', collapse); return () => media.removeEventListener('change', collapse) }, [])
  const draggedPanel = useRef<number | null>(null)
  const pendingDragUpdate = useRef<(() => void) | null>(null), dragFrame = useRef<number | null>(null)
  const flushDragUpdate = () => { if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current); dragFrame.current = null; const update = pendingDragUpdate.current; pendingDragUpdate.current = null; update?.() }
  const queueDragUpdate = (update: () => void) => { pendingDragUpdate.current = update; if (dragFrame.current === null) dragFrame.current = requestAnimationFrame(flushDragUpdate) }
  useEffect(() => () => { if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current); pendingDragUpdate.current = null }, [])
  const [projectId, setProjectId] = useState<string | null>(null), [revision, setRevision] = useState<string | null>(null), [projectName, setProjectName] = useState('未命名工程')
  const [projectQuery, setProjectQuery] = useState(''), [projectSort, setProjectSort] = useState<'updated' | 'name'>('updated')
  const [projects, setProjects] = useState<CanvasProjectSummary[]>([]), [projectDialog, setProjectDialog] = useState(false), [editorOpen, setEditorOpen] = useState(false), [confirmReturn, setConfirmReturn] = useState(false), [projectsLoading, setProjectsLoading] = useState(true), [projectsFailed, setProjectsFailed] = useState(false), [saving, setSaving] = useState(false)
  const [items, setItems] = useState<Item[]>([]), [selected, setSelected] = useState<string | null>(null), [assets, setAssets] = useState<CanvasAsset[]>([])
  const [selectedLayers, setSelectedLayers] = useState<string[]>([])
  const copiedLayers = useRef<Item[]>([])
  useEffect(() => { setSelectedLayers([]); copiedLayers.current = [] }, [projectId])
  useEffect(() => { setSelectedLayers([]) }, [activePanel])
  const [tab, setTab] = useState<'materials' | 'layouts' | 'text' | 'image' | 'background' | 'ai' | 'mine'>('materials'), [candidate, setCandidate] = useState<CanvasAsset | null>(null)
  const [generateDialog, setGenerateDialog] = useState(false), [generateTopic, setGenerateTopic] = useState(''), [generateWarnings, setGenerateWarnings] = useState<string[]>([]), [generationProgress, setGenerationProgress] = useState<import('../../../shared/whiteboard').CanvasGenerationProgress | null>(null), [generationCancelling, setGenerationCancelling] = useState(false)
  const [generateImages, setGenerateImages] = useState(true)
  const [projectSettingsTab, setProjectSettingsTab] = useState('general')
  const [generationRecords, setGenerationRecords] = useState<import('../../../shared/whiteboard').CanvasActiveGeneration[]>([])
  const [queuedProjects, setQueuedProjects] = useState<import('../../../shared/whiteboard').CanvasQueuedProject[]>([])
  const [libraryRefreshing, setLibraryRefreshing] = useState(false)
  const libraryRefreshBusy = useRef(false), libraryRefreshEpoch = useRef(0)
  const [generationConfig, setGenerationConfig] = useState<WhiteboardGenerationConfig>({ ...defaultWhiteboardGenerationConfig })
  useEffect(() => window.canvasApi.onGenerationProgress(setGenerationProgress), [])
  const [prompt, setPrompt] = useState(''), [usage, setUsage] = useState<Generated[]>([]), [loading, setLoading] = useState(false), [error, setError] = useState('')
  useEffect(() => { if (error) showMessage(error, !/已保存|成功/.test(error)) }, [error, showMessage])
  const [resumeRecordId, setResumeRecordId] = useState<string | null>(null)
  const [resultOpen, setResultOpen] = useState(false), [generationReview, setGenerationReview] = useState<string | null>(null)
  const [zoom, setZoom] = useState(100), [background, setBackground] = useState<CanvasBackground>(defaultBackground)
  const [backgroundCandidate, setBackgroundCandidate] = useState<CanvasAsset | null>(null), [backgroundUsage, setBackgroundUsage] = useState<Generated[]>([]), [adjustBackground, setAdjustBackground] = useState(false)
  const backgroundDrag = useRef<{ x: number; y: number; bx: number; by: number; excessX: number; excessY: number } | null>(null)
  const [ratio, setRatio] = useState<'landscape' | 'vertical'>('landscape'), [pen, setPen] = useState<Pen>('pencil'), [time, setTime] = useState<number | null>(null), [exporting, setExporting] = useState(false), [confirmExit, setConfirmExit] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null), imagesRef = useRef(new Map<string, HTMLImageElement>()), drag = useRef<{ item: Item; dx: number; dy: number; resize: boolean } | null>(null), dragPreview = useRef<{ id: string; bounds: { x: number; y: number; w: number; h: number } } | null>(null), cancel = useRef(false), allowClose = useRef(false)
  const [imageVersion, setImageVersion] = useState(0)
  const [draggingItem, setDraggingItem] = useState(false)
  useEffect(() => { if (tab !== 'background') setAdjustBackground(false) }, [tab])
  const [generationUsage, setGenerationUsage] = useState<CanvasProjectData['generationUsage']>(undefined)
  const [history, setHistory] = useState<CanvasHistory[]>([]), [future, setFuture] = useState<CanvasHistory[]>([])
  const current = items.find(item => item.id === selected), timeline = useMemo(() => canvasTimeline(items.filter(item => !item.hidden)), [items]), total = useMemo(() => totalTime(items), [items])
  const currentTiming = (resolvedTiming?.panelId === panels[activePanel].id ? resolvedTiming.entries : timeline).find(entry => entry.item.id === selected)
  useEffect(() => { if (selected) { setRightTab('properties'); setPropertiesOpen(true) } }, [selected])
  const projectData: CanvasProjectData = useMemo(() => ({ version: 1, generationConfig, generationUsage, subtitles, voice, name: projectName, panels: panels.map((panel, index) => { const source = index === activePanel ? { ...panel, items, background, ratio } : panel; return { id: source.id, name: source.name, items: source.items, background: source.background, narration: source.narration, cueNarration: source.cueNarration, pendingStickers: source.pendingStickers, holdSeconds: source.holdSeconds, ratio: source.ratio } }), assets, activePanel, pen }), [generationConfig, generationUsage, subtitles, voice, projectName, panels, activePanel, items, background, ratio, assets, pen])
  const missingImages = useMemo(() => {
    const missing = new Map<string, string[]>()
    const add = (src: string | null | undefined, label: string) => { if (src?.startsWith('asset:')) missing.set(src, [...(missing.get(src) ?? []), label]) }
    for (const panel of projectData.panels) { add(panel.background.image, `${panel.name}的背景`); for (const item of panel.items) add(item.image, `${panel.name}的图片`) }
    for (const asset of projectData.assets) { add(asset.image, `素材“${asset.name}”`); add(asset.original, `素材“${asset.name}”的原图`) }
    return [...missing].map(([reference, labels]) => ({ reference, labels: [...new Set(labels)] }))
  }, [projectData])
  const fingerprintProject = useRef(createCanvasFingerprint()).current
  const fingerprint = useMemo(() => fingerprintProject(projectData), [projectData, fingerprintProject])
  const [savedFingerprint, setSavedFingerprint] = useState(fingerprint)
  const [autoSaveBlocked, setAutoSaveBlocked] = useState(false)
  const saveInFlight = useRef(false)
  const dirty = fingerprint !== savedFingerprint
  async function refreshGenerationRecords(): Promise<void> { try { const result = await window.canvasApi.listActiveGenerations(); if (result.ok) setGenerationRecords(result.value); else setError(result.error) } catch (error) { console.error('读取画布生成状态失败', error); setError(typeof window.canvasApi?.listActiveGenerations !== 'function' || (error instanceof Error && /no handler registered for.*whiteboard:canvas-active-generations/i.test(error.message)) ? '画布接口尚未更新，请完全退出并重新启动应用。' : '无法读取生成记录，请查看应用日志并重试。') } }
  async function showMigrationWarnings(): Promise<void> {
    const result = await window.canvasApi.projectMigrationWarnings()
    if (result.ok && result.value.length) showMessage(`${result.value.length} 个旧工程未能迁移，原文件已保留：${result.value.slice(0, 3).join('、')}。请检查工作区的白板画布工程目录后刷新。`, true)
  }
  async function refreshProjects(): Promise<void> { setProjectsLoading(true); setProjectsFailed(false); setError(''); const hasListProjects = typeof window.canvasApi?.listProjects === 'function'; try { if (!hasListProjects) throw new Error('画布工程接口不可用'); const result = await window.canvasApi.listProjects(); if (result.ok) { setProjects(result.value); await showMigrationWarnings() } else { setProjectsFailed(true); showMessage(result.error, true) } } catch (error) { console.error('读取画布工程列表失败', error); setProjectsFailed(true); showMessage(canvasProjectListError(error, hasListProjects), true) } finally { setProjectsLoading(false) } }
  async function projectAction(id: string, action: 'copy' | 'delete'): Promise<void> {
    if (projectActionBusy) return
    setProjectActionBusy(true)
    try {
      const result = action === 'copy' ? await window.canvasApi.copyProject(id) : await window.canvasApi.deleteProject(id)
      if (!result.ok) showMessage(result.error, true)
      else showMessage(action === 'copy' ? '工程已复制。' : '工程已移到废纸篓。')
      await refreshProjects()
    } catch (error) { console.error('画布工程操作失败', error); showMessage('操作失败，请重新启动应用后重试。', true); await refreshProjects() }
    finally { setProjectActionBusy(false) }
  }
  async function exportProject(id: string): Promise<void> {
    if (projectActionBusy) return
    setProjectActionBusy(true)
    try { const result = await window.canvasApi.exportProject(id); if (!result.ok) showMessage(result.error, true); else if (result.value) showMessage('工程备份已导出。') }
    catch { showMessage('工程备份导出失败，请重试。', true) } finally { setProjectActionBusy(false) }
  }
  async function importProject(): Promise<void> {
    if (projectActionBusy) return
    setProjectActionBusy(true)
    try { const result = await window.canvasApi.importProject(); if (!result.ok) showMessage(result.error, true); else if (result.value) { showMessage('工程备份已导入。'); await refreshProjects() } }
    catch { showMessage('工程备份导入失败，请检查文件后重试。', true) } finally { setProjectActionBusy(false) }
  }
  async function refreshLibrary(): Promise<void> {
    if (libraryRefreshBusy.current) return
    libraryRefreshBusy.current = true; libraryRefreshEpoch.current++; setLibraryRefreshing(true)
    try {
      const [projectsResult, recordsResult, queuedResult] = await Promise.all([window.canvasApi.listProjects(), window.canvasApi.listActiveGenerations(), window.canvasApi.listQueuedProjects()])
      if (!projectsResult.ok || !recordsResult.ok || !queuedResult.ok) {
        const error = !projectsResult.ok ? projectsResult.error : !recordsResult.ok ? recordsResult.error : !queuedResult.ok ? queuedResult.error : '刷新失败。'
        showMessage(error, true); return
      }
      setProjects(projectsResult.value); setGenerationRecords(recordsResult.value); setQueuedProjects(queuedResult.value); setProjectsFailed(false); await showMigrationWarnings()
    } catch { showMessage('刷新工程列表失败，请稍后重试。', true) }
    finally { libraryRefreshBusy.current = false; setLibraryRefreshing(false) }
  }
  useEffect(() => { if (restoreStarted.current) return; restoreStarted.current = true; void refreshProjects(); void refreshGenerationRecords(); void (async () => { try { const result = await window.canvasApi.listQueuedProjects(); if (result.ok) setQueuedProjects(result.value) } catch (error) { console.error('读取画布队列失败', error) } })(); void (async () => { if (initialProject.current) await openProject(initialProject.current); setRestoring(false) })() }, [])
  useEffect(() => {
    let live = true, refreshing = false
    const refresh = async () => {
      if (refreshing || libraryRefreshBusy.current) return
      refreshing = true
      const epoch = libraryRefreshEpoch.current
      try {
        const [projectsResult, recordsResult, queuedResult] = await Promise.all([editorOpen ? Promise.resolve(null) : window.canvasApi.listProjects(), window.canvasApi.listActiveGenerations(), editorOpen ? Promise.resolve(null) : window.canvasApi.listQueuedProjects()])
        if (live && epoch === libraryRefreshEpoch.current && projectsResult?.ok) { setProjects(projectsResult.value); setProjectsFailed(false) }
        if (live && epoch === libraryRefreshEpoch.current && recordsResult.ok) setGenerationRecords(recordsResult.value)
        if (live && epoch === libraryRefreshEpoch.current && queuedResult?.ok) setQueuedProjects(queuedResult.value)
      } catch { /* Keep the last successful list until the next refresh. */ } finally { refreshing = false }
    }
    if (editorOpen) void refresh()
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => { live = false; window.clearInterval(timer) }
  }, [editorOpen])
  async function saveProject(): Promise<void> {
    if (saveInFlight.current || saving || loading || exporting) return
    if (!projectName.trim()) { setError('请输入工程名称后保存。'); setProjectDialog(true); return }
    const data = { ...projectData, name: projectName.trim() }, saved = fingerprintProject(data)
    saveInFlight.current = true; setSaving(true); setError('')
    try { const result = await window.canvasApi.saveProject(projectId, revision, data); if (!result.ok) { setAutoSaveBlocked(true); setError(result.error); return }; setProjectId(result.value.id); setRevision(result.value.revision); setProjectName(currentName => currentName === projectName ? data.name : currentName); setSavedFingerprint(saved); setAutoSaveBlocked(false) } catch { setAutoSaveBlocked(true); setError('工程保存失败，请重试。') } finally { saveInFlight.current = false; setSaving(false) }
  }
  useEffect(() => {
    if (!editorOpen || !projectId || !revision || !dirty || !projectName.trim() || saving || loading || exporting || draggingItem || autoSaveBlocked) return
    const timer = window.setTimeout(() => { void saveProject() }, 1500)
    return () => window.clearTimeout(timer)
  }, [editorOpen, projectId, revision, fingerprint, dirty, projectName, saving, loading, exporting, draggingItem, autoSaveBlocked])
  useEffect(() => { setAutoSaveBlocked(false) }, [projectId])
  async function openProject(id: string, fallbackTopic = ''): Promise<void> {
    setSaving(true); setError('')
    try {
      const result = await window.canvasApi.loadProject(id)
      if (!result.ok) { setError(result.error); return }
      const { id: nextId, revision: nextRevision, updatedAt: _updatedAt, ...data } = result.value
      setAutoSaveBlocked(false)
      data.generationConfig ??= { ...defaultWhiteboardGenerationConfig }
      const sources = new Set<string>()
      for (const asset of data.assets) { sources.add(asset.image); sources.add(asset.original) }
      for (const panel of data.panels) { if (panel.background.image) sources.add(panel.background.image); for (const item of panel.items) if (item.image) sources.add(item.image) }
      await Promise.all([...sources].filter(src => !src.startsWith('asset:')).map(prepareBackground))
      const nextPanels = data.panels.map(panel => ({ ...panel, items: panel.items.map((item, index) => ({ ...item, drawOrder: item.drawOrder ?? index, wait: item.wait ?? (index === 0 ? .3 : .45) })), history: [], future: [] })), active = nextPanels[data.activePanel]
      data.panels = nextPanels.map(({ history: _history, future: _future, ...panel }) => panel)
      setGenerateWarnings([]); setGenerationReview(null); setResultOpen(false); setGenerateTopic(fallbackTopic)
      try { const records = await window.canvasApi.listGenerationRecords(); if (records.ok) { setGenerateTopic(latestCanvasGenerationTopic(records.value, nextId) ?? fallbackTopic); const latest = records.value.find(record => (record.projectId === nextId || record.targetProjectId === nextId) && record.status !== 'running'); setResumeRecordId(latest?.projectAvailable && (latest.status !== 'complete' || latest.warnings.length > 0) ? latest.id : null); if (latest) { setGenerateWarnings(latest.warnings); setGenerationReview(latest.review) } } else showMessage('无法读取生成结果，请稍后重新打开工程。', true) } catch { showMessage('无法读取生成结果，请稍后重新打开工程。', true) }
      setPanels(nextPanels); setActivePanel(data.activePanel); setItems(active.items); setBackground(active.background); setRatio(active.ratio); setHistory([]); setFuture([]); setAssets(data.assets); setGenerationConfig(data.generationConfig); setGenerationUsage(data.generationUsage); setPen(data.pen); setVoice(data.voice); setSubtitles(data.subtitles); setProjectId(nextId); setRevision(nextRevision); setProjectName(data.name); setSavedFingerprint(fingerprintProject({ version: data.version, generationConfig: data.generationConfig, generationUsage: data.generationUsage, subtitles: data.subtitles, voice: data.voice, name: data.name, panels: data.panels, assets: data.assets, activePanel: data.activePanel, pen: data.pen })); setSelected(null); setTime(null); setAdjustBackground(false); setCandidate(null); setBackgroundCandidate(null); setProjectDialog(false); window.history.replaceState(null, '', canvasProjectRoute(nextId)); setEditorOpen(true)
    } catch { setError('工程或素材无法读取，当前内容已保留。') } finally { setSaving(false) }
  }
  async function generateProject(): Promise<void> {
    if (!generateTopic.trim() || loading || !projectId || !revision || dirty) return
    setLoading(true); setError(''); setGenerateWarnings([]); setGenerationProgress(null); setGenerationCancelling(false)
    try {
      const result = await window.canvasApi.generateProject(generateTopic.trim(), voice, { id: projectId, revision }, { generateImages })
      if (!result.ok) { setError(result.error); return }
      setGenerateDialog(false); await refreshProjects(); await openProject(result.value.project.id, generateTopic.trim())
      setGenerateWarnings(result.value.warnings); if (result.value.warnings.length) setResultOpen(true); else showMessage('画布已生成。')
    } catch { setError('生成画布失败，请检查模型设置后重试。') } finally { setLoading(false); setGenerationProgress(null); setGenerationCancelling(false); await refreshGenerationRecords() }
  }
  async function resumeProjectGeneration(): Promise<void> {
    if (!resumeRecordId || dirty || loading || saving || exporting) return
    setLoading(true); setError(''); setGenerationProgress(null); setGenerationCancelling(false); setGenerateDialog(true)
    try {
      const result = await window.canvasApi.resumeGeneration(resumeRecordId)
      if (!result.ok) { setError(result.error); return }
      setGenerateDialog(false); await openProject(result.value.project.id)
      setGenerateWarnings(result.value.warnings)
      if (result.value.warnings.length) setResultOpen(true); else showMessage('未完成的生成已处理。')
    } catch { setError('继续生成失败，请检查模型设置后重试。') }
    finally { setLoading(false); setGenerationProgress(null); setGenerationCancelling(false); await refreshGenerationRecords() }
  }
  async function newProject(): Promise<void> {
    const panel: CanvasPanel = { id: crypto.randomUUID(), name: '画布 1', items: [], background: defaultBackground, narration: '', holdSeconds: 2, ratio: 'landscape', history: [], future: [] }
    const data: CanvasProjectData = { version: 1, generationConfig: { ...defaultWhiteboardGenerationConfig }, subtitles: defaultCanvasSubtitles, voice: { mode: 'local', configId: '', speaker: 'zh_female_vv_uranus_bigtts', speed: 1 }, name: '未命名工程', panels: [{ id: panel.id, name: panel.name, items: panel.items, background: panel.background, narration: panel.narration, holdSeconds: panel.holdSeconds, ratio: panel.ratio }], assets: [], activePanel: 0, pen: 'pencil' }
    setSaving(true); setError('')
    try {
      const result = await window.canvasApi.saveProject(null, null, data)
      if (!result.ok) { setError(result.error); return }
      setGenerateWarnings([]); setGenerationReview(null); setResultOpen(false); setResumeRecordId(null); setGenerateTopic('')
      setProjectId(result.value.id); setRevision(result.value.revision)
      setPanels([panel]); setActivePanel(0); setItems([]); setBackground(defaultBackground); setRatio('landscape'); setHistory([]); setFuture([]); setAssets([]); setGenerationConfig({ ...defaultWhiteboardGenerationConfig }); setGenerationUsage(undefined); setPen('pencil'); setVoice(data.voice); setSubtitles(data.subtitles); setProjectName(data.name); setSavedFingerprint(fingerprintProject({ version: data.version, generationConfig: data.generationConfig, generationUsage: data.generationUsage, subtitles: data.subtitles, voice: data.voice, name: data.name, panels: data.panels, assets: data.assets, activePanel: data.activePanel, pen: data.pen })); setSelected(null); setTime(null); setAdjustBackground(false); setCandidate(null); setBackgroundCandidate(null); setProjectDialog(false); window.history.replaceState(null, '', canvasProjectRoute(result.value.id)); setEditorOpen(true)
    } catch { setError('新建工程失败，请重试。') } finally { setSaving(false) }
  }
  function returnToLibrary(): void { window.history.replaceState(null, '', canvasProjectRoute(null)); setTime(null); setSavedFingerprint(fingerprint); setEditorOpen(false); setError(''); void refreshProjects() }

  useEffect(() => { onBusy(dirty || draggingItem || loading || exporting || saving); return () => onBusy(false) }, [dirty, draggingItem, loading, exporting, saving, onBusy])
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => { if (!allowClose.current && (dirty || draggingItem || loading || exporting || saving)) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty, draggingItem, loading, exporting, saving])
  useEffect(() => () => { cancel.current = true }, [])
  const leaferRenderer = useRef<LeaferCanvasRenderer | null>(null)
  useEffect(() => () => { leaferRenderer.current?.destroy(); leaferRenderer.current = null }, [])
  const paintPlayback = useCallback((canvas: HTMLCanvasElement, panel: CanvasProjectData['panels'][number], at: number, schedule?: { item: { id: string }; start: number; end: number; previousEnd: number }[]) => paint(canvas, panel.items, imagesRef.current, null, at, pen, panel.background, schedule), [pen])
  const repaint = useCallback(() => { const canvas = canvasRef.current; if (!canvas) return; const frame = timelineFrame.current?.panelId === panels[activePanel].id ? timelineFrame.current : null; const at = frame?.time ?? time; const preview = dragPreview.current; const displayedItems = preview ? items.map(item => item.id === preview.id ? { ...item, ...preview.bounds } : item) : items; if (at === null) { if (!leaferRenderer.current || leaferRenderer.current.width !== canvas.width || leaferRenderer.current.height !== canvas.height) { leaferRenderer.current?.destroy(); leaferRenderer.current = new LeaferCanvasRenderer(canvas.width, canvas.height, () => repaintFrame.current()) }; if (!leaferRenderer.current.render(canvas, displayedItems, imagesRef.current, background, selected)) paint(canvas, displayedItems, imagesRef.current, selected, null, pen, background) } else paint(canvas, items, imagesRef.current, selected, at, pen, background, frame?.timing); if (frame) { if (subtitles.enabled && frame.caption) drawCaption(canvas, frame.caption, subtitles); return }; const text = splitNarration(panels[activePanel].narration.trim())[0]; if (subtitles.enabled && (text || rightTab === 'subtitles')) drawCaption(canvas, text || '字幕样式示例', subtitles) }, [items, selected, time, pen, background, panels, activePanel, subtitles, rightTab])
  repaintFrame.current = repaint
  useEffect(() => { leaferRenderer.current?.invalidate(); repaint() }, [ratio, imageVersion, editorOpen])
  useEffect(() => { repaint() }, [repaint])
  const activeFonts = useMemo(() => [...new Set(items.filter(item => item.kind === 'text' && item.fontFamily).map(item => item.fontFamily))].sort().join('\n'), [items])
  useEffect(() => { let active = true; void loadCanvasFonts([...activeFonts.split('\n').filter(Boolean).map(fontFamily => ({ kind: 'text', fontFamily })), ...(subtitles.enabled ? [{ kind: 'text', fontFamily: subtitles.fontFamily ?? subtitleFont }] : [])]).then(() => { if (active) { leaferRenderer.current?.invalidate(); repaintFrame.current() } }).catch(() => { if (active) setError('内置字体加载失败，请重新打开画布后重试。') }); return () => { active = false } }, [activeFonts, subtitles.enabled, subtitles.fontFamily])
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target
      if (event.defaultPrevented || event.isComposing || event.repeat || drag.current || exporting || loading || saving || confirmExit || confirmReturn || confirmDeletePanel || !editorOpen || !(target instanceof HTMLElement)) return
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') { event.preventDefault(); void saveProject(); return }
      if (projectDialog || (target.closest('input, textarea, select, button, [contenteditable="true"], [role="dialog"]') && !target.closest('.wb-layers-panel'))) return
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c') {
        const ids = selectedLayers.length ? selectedLayers : selected ? [selected] : []
        const copies = items.filter(item => ids.includes(item.id))
        if (copies.length) { event.preventDefault(); copiedLayers.current = structuredClone(copies); showMessage(`已复制 ${copies.length} 个图层。`) }
        return
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v') {
        if (!copiedLayers.current.length || items.length + copiedLayers.current.length > 1000) return
        event.preventDefault(); checkpoint()
        const groups = new Map<string, string>(), firstOrder = items.reduce((max, item) => Math.max(max, item.drawOrder ?? 0), -1) + 1
        const copies = copiedLayers.current.map((item, index) => { if (item.cueGroup && !groups.has(item.cueGroup)) groups.set(item.cueGroup, crypto.randomUUID()); return { ...structuredClone(item), id: crypto.randomUUID(), x: Math.min(1 - item.w, item.x + .02), y: Math.min(1 - item.h, item.y + .02), drawOrder: firstOrder + index, cueGroup: item.cueGroup ? groups.get(item.cueGroup) : undefined } })
        setItems(old => [...old, ...copies]); setSelectedLayers(copies.map(item => item.id)); setSelected(copies.length === 1 ? copies[0].id : null)
        return
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z') {
        const from = event.shiftKey ? future : history, snapshot = from.at(-1)
        if (!snapshot) return
        event.preventDefault(); setTime(null); setSelected(null)
        if (event.shiftKey) { setHistory(old => [...old, { items, background, holdSeconds: panels[activePanel].holdSeconds }]); setFuture(old => old.slice(0, -1)) }
        else { setFuture(old => [...old, { items, background, holdSeconds: panels[activePanel].holdSeconds }]); setHistory(old => old.slice(0, -1)) }
        setItems(snapshot.items); setBackground(snapshot.background); setPanels(old => old.map((panel, index) => index === activePanel ? { ...panel, holdSeconds: snapshot.holdSeconds } : panel))
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [items, selected, selectedLayers, background, history, future, loading, exporting, saving, confirmExit, confirmReturn, confirmDeletePanel, editorOpen, time, total, projectDialog, fingerprint, projectId, revision])
  function finishCanvasDrag(): void {
    flushDragUpdate()
    const preview = dragPreview.current
    dragPreview.current = null; drag.current = null; backgroundDrag.current = null; setDraggingItem(false)
    if (preview) setItems(old => old.map(item => item.id === preview.id ? { ...item, ...preview.bounds } : item))
  }
  function switchPanel(index: number, create: 'empty' | 'copy' | null = null): void {
    if (create && panels.length >= 100) return
    const next = [...panels]
    next[activePanel] = { ...next[activePanel], items, background, ratio, history, future }
    if (create) {
      const used = new Set(next.map(panel => panel.name)); let number = 1
      while (used.has(`画布 ${number}`)) number++
      const source = next[activePanel]
      const panel: CanvasPanel = { id: crypto.randomUUID(), name: `画布 ${number}`, items: create === 'copy' ? items.map(item => ({ ...item, id: crypto.randomUUID() })) : [], background: create === 'copy' ? { ...background } : defaultBackground, narration: create === 'copy' ? source.narration : '', cueNarration: create === 'copy' ? source.cueNarration : undefined, pendingStickers: create === 'copy' ? source.pendingStickers?.slice() : undefined, holdSeconds: create === 'copy' ? source.holdSeconds : 2, ratio: create === 'copy' ? ratio : 'landscape', history: [], future: [] }
      index = create === 'copy' ? activePanel + 1 : next.length
      next.splice(index, 0, panel)
    }
    const target = next[index]
    setPanels(next); setActivePanel(index); setItems(target.items); setBackground(target.background); setRatio(target.ratio); setHistory(target.history); setFuture(target.future)
    setSelected(null); setTime(null); timelineFrame.current = null; setAdjustBackground(false); drag.current = null; backgroundDrag.current = null
  }
  function movePanel(from: number, to: number): void {
    if (from === to || from < 0 || to < 0 || from >= panels.length || to >= panels.length) return
    const next = [...panels]
    next[activePanel] = { ...next[activePanel], items, background, ratio, history, future }
    const selectedId = next[activePanel].id
    const [moved] = next.splice(from, 1); next.splice(to, 0, moved)
    setPanels(next); setActivePanel(next.findIndex(panel => panel.id === selectedId))
  }
  function deletePanel(): void {
    if (panels.length <= 1) return
    const next = panels.filter((_, index) => index !== activePanel), index = Math.min(activePanel, next.length - 1), target = next[index]
    setPanels(next); setActivePanel(index); setItems(target.items); setBackground(target.background); setRatio(target.ratio); setHistory(target.history); setFuture(target.future)
    setSelected(null); setTime(null); setAdjustBackground(false); setConfirmDeletePanel(false)
  }
  function requestDeletePanel(): void {
    if (items.length || (background.image && background.image !== lightWoodImage) || panels[activePanel].narration.length) setConfirmDeletePanel(true)
    else deletePanel()
  }
  function moveLayer(id: string, delta: -1 | 1): void {
    const index = items.findIndex(item => item.id === id), target = index + delta
    if (index < 0 || target < 0 || target >= items.length) return
    checkpoint()
    setItems(old => moveCanvasLayer(old, id, delta))
  }
  function selectListItem(id: string): void { setTimelineReset(value => value + 1); setSelected(id); setTime(null); if (tab === 'background') setTab('materials') }
  function alignLayers(edge: 'left' | 'center' | 'top' | 'middle'): void {
    const chosen = items.filter(item => selectedLayers.includes(item.id))
    if (chosen.length < 2) return
    const left = Math.min(...chosen.map(item => item.x)), right = Math.max(...chosen.map(item => item.x + item.w)), top = Math.min(...chosen.map(item => item.y)), bottom = Math.max(...chosen.map(item => item.y + item.h))
    checkpoint()
    setItems(old => old.map(item => !selectedLayers.includes(item.id) ? item : { ...item, ...(edge === 'left' ? { x: left } : edge === 'center' ? { x: clamp((left + right - item.w) / 2, 0, 1 - item.w) } : edge === 'top' ? { y: top } : { y: clamp((top + bottom - item.h) / 2, 0, 1 - item.h) }) }))
  }
  function itemLabel(item: Item): string { return item.kind === 'text' ? item.text.trim().replace(/\s+/g, ' ').slice(0, 24) || '空文字' : item.kind === 'vector' ? findBuiltin(item.builtinId)?.name || kinds[item.kind] : kinds[item.kind] }
  function checkpoint(): void { setHistory(old => [...old.slice(-39), { items, background, holdSeconds: panels[activePanel].holdSeconds }]); setFuture([]); setTime(null) }
  function add(kind: Kind, image?: string, patch?: Partial<Item>): void { checkpoint(); const item = { ...createItem(kind, image), ...patch, drawOrder: items.length ? Math.max(...items.map((value, index) => value.drawOrder ?? index)) + 1 : 0, wait: items.length ? .45 : .3 }; setItems(old => [...old, item]); setSelected(item.id) }
  function update(patch: Partial<Item>, record = true): void { if (!current) return; if (record) checkpoint(); setItems(old => old.map(i => i.id === current.id ? { ...i, ...patch, ...(patch.wait !== undefined ? { cueOffset: undefined } : {}) } : i)) }
  function addAsset(asset: CanvasAsset): void { for (const src of new Set([asset.image, asset.original])) { if (imagesRef.current.get(src)?.naturalWidth) continue; const image = new Image(); image.onload = () => setImageVersion(v => v + 1); image.src = src; imagesRef.current.set(src, image) }; setAssets(old => [...old, asset]) }
  async function retryPendingSticker(itemId: string): Promise<void> {
    const target = items.find(item => item.id === itemId && item.pendingDescription)
    if (!target?.pendingDescription) return
    const description = target.pendingDescription
    const duplicateIndex = items.filter(item => item.pendingDescription === description).findIndex(item => item.id === itemId)
    const pendingIndex = panels[activePanel].pendingStickers?.reduce((found, value, index) => { if (found.index >= 0 || value !== description) return found; return found.count === duplicateIndex ? { count: found.count, index } : { count: found.count + 1, index: -1 } }, { count: 0, index: -1 }).index ?? -1
    setLoading(true); setError('')
    try {
      const result = await window.canvasApi.generateImage(description)
      if (!result.ok) { setGenerationUsage(old => [...(old ?? []).slice(-99), { stage: 'image', model: '', status: 'failed', inputTokens: null, outputTokens: null, totalTokens: null, images: null }]); setError(result.error); return }
      checkpoint(); addAsset(result.value.asset)
      setGenerationUsage(old => [...(old ?? []).slice(-99), { stage: 'image', model: result.value.model, status: 'success', ...result.value.usage }])
      setItems(old => old.map(item => item.id === target.id ? { ...item, image: result.value.asset.image, pendingDescription: undefined } : item))
      setPanels(old => old.map((panel, index) => index === activePanel ? { ...panel, pendingStickers: panel.pendingStickers?.filter((_, i) => i !== pendingIndex) } : panel))
    } catch { setGenerationUsage(old => [...(old ?? []).slice(-99), { stage: 'image', model: '', status: 'failed', inputTokens: null, outputTokens: null, totalTokens: null, images: null }]); setError('图片生成失败，请重试。') } finally { setLoading(false) }
  }
  async function importImage(): Promise<void> { setError(''); setLoading(true); try { const result = await window.canvasApi.importImage(); if (!result.ok) setError(result.error); else if (result.value) addAsset(result.value) } catch { setError('图片导入失败，请重试。') } finally { setLoading(false) } }
  async function repairImage(reference: string): Promise<void> {
    if (loading || saving || exporting) return
    setLoading(true)
    try {
      const result = await window.canvasApi.importImage()
      if (!result.ok) { setError(result.error); return }
      if (!result.value) return
      const replacement = result.value.original
      await prepareBackground(replacement)
      const replace = (value: string | null | undefined) => value === reference ? replacement : value
      setPanels(old => old.map(panel => ({ ...panel, background: { ...panel.background, image: replace(panel.background.image) ?? null }, items: panel.items.map(item => ({ ...item, image: replace(item.image) ?? undefined })), history: [], future: [] })))
      setItems(old => old.map(item => ({ ...item, image: replace(item.image) ?? undefined })))
      setBackground(old => ({ ...old, image: replace(old.image) ?? null }))
      setAssets(old => old.map(asset => ({ ...asset, image: replace(asset.image) ?? asset.image, original: replace(asset.original) ?? asset.original })))
      setHistory([]); setFuture([])
      showMessage('图片已重新关联，请保存工程。')
    } catch { setError('图片重新关联失败，请重试。') } finally { setLoading(false) }
  }
  async function generate(): Promise<void> { if (!prompt.trim()) return; setError(''); setLoading(true); const name = prompt.trim(); try { const result = await window.canvasApi.generateImage(name); if (!result.ok) { setError(result.error); setUsage(old => [...old, { name, model: '未知', status: '失败', usage: null }]) } else { addAsset(result.value.asset); setCandidate(result.value.asset); setUsage(old => [...old, { name, model: result.value.model, status: '成功', usage: result.value.usage }]) } } catch { setError('素材生成失败，请重试。'); setUsage(old => [...old, { name, model: '未知', status: '失败', usage: null }]) } finally { setLoading(false) } }
  async function prepareBackground(src: string): Promise<void> { if (imagesRef.current.get(src)?.naturalWidth) return; const image = new Image(); image.src = src; await image.decode(); if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片无法读取，请选择其他图片。'); imagesRef.current.set(src, image); setImageVersion(v => v + 1) }
  useEffect(() => { void prepareBackground(lightWoodImage).catch(() => showMessage('浅木纹背景加载失败，请检查应用资源。', true)) }, [])
  async function selectBackground(asset: CanvasAsset): Promise<void> { try { await prepareBackground(asset.original); checkpoint(); setBackground(old => ({ ...old, image: asset.original, name: asset.name, mode: 'cover', scale: 1, x: .5, y: .5 })); setAdjustBackground(false); setError('') } catch { setError('背景图片加载失败，原背景已保留。') } }
  async function importBackground(): Promise<void> { setLoading(true); setError(''); try { const result = await window.canvasApi.importImage(); if (!result.ok) setError(result.error); else if (result.value) { await selectBackground(result.value); addAsset(result.value) } } catch { setError('背景图片导入失败，原背景已保留。') } finally { setLoading(false) } }
  async function generateBackground(description: string): Promise<void> { setLoading(true); setError(''); try { const result = await window.canvasApi.generateImage(description, 'background', ratio); if (!result.ok) { setError(result.error); setBackgroundUsage(old => [...old, { name: description, model: '未知', status: '失败', usage: null }]) } else { await prepareBackground(result.value.asset.original); addAsset(result.value.asset); setBackgroundCandidate(result.value.asset); setBackgroundUsage(old => [...old, { name: description, model: result.value.model, status: '成功', usage: result.value.usage }]) } } catch { setError('背景生成或加载失败，原背景已保留。'); setBackgroundUsage(old => [...old, { name: description, model: '未知', status: '失败', usage: null }]) } finally { setLoading(false) } }
  async function selectPreset(kind: 'wood' | 'paper' | 'grid' | 'dots'): Promise<void> { try { const src = kind === 'wood' ? lightWoodImage : createBackgroundTile(kind); await prepareBackground(src); checkpoint(); if (kind === 'wood') setBackground({ ...defaultBackground }); else setBackground(old => ({ ...old, image: src, name: { paper: '暖色纸张', grid: '浅色网格', dots: '浅色圆点' }[kind], mode: 'tile', scale: 1, x: .5, y: .5 })); setAdjustBackground(false); setError('') } catch { setError('内置背景加载失败，原背景已保留。') } }
  async function applyWoodToAll(): Promise<void> {
    try {
      await prepareBackground(lightWoodImage); checkpoint()
      setPanels(old => old.map((panel, index) => index === activePanel ? { ...panel, background: { ...defaultBackground } } : { ...panel, background: { ...defaultBackground }, history: [...panel.history, { items: panel.items, background: panel.background, holdSeconds: panel.holdSeconds }], future: [] }))
      setBackground({ ...defaultBackground }); setAdjustBackground(false)
      showMessage('已为所有画布应用浅木纹，请保存工程。')
    } catch { showMessage('浅木纹背景加载失败，请重试。', true) }
  }
  function changeBackground(patch: Partial<CanvasBackground>): void { checkpoint(); setBackground(old => ({ ...old, ...patch })) }
  async function closeEditor(): Promise<void> { allowClose.current = true; try { await onBack() } catch { allowClose.current = false; setError('无法关闭画布，请重试。') } }
  function point(event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } { const rect = event.currentTarget.getBoundingClientRect(); return { x: clamp((event.clientX-rect.left)/rect.width), y: clamp((event.clientY-rect.top)/rect.height) } }
  async function exportVideo(): Promise<void> {
    const canvas = canvasRef.current; if (!canvas || !items.length) return
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) { setError('当前环境不支持视频录制。'); return }
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(v => MediaRecorder.isTypeSupported(v)); if (!mime) { setError('当前环境不支持 WebM 视频录制。'); return }
    cancel.current = false; setExporting(true); setError(''); let stream: MediaStream | null = null
    try {
      await Promise.all([loadCanvasFonts(items), ...[...imagesRef.current.values()].map(img => img.decode())])
      if (cancel.current) return
      paint(canvas, items, imagesRef.current, null, 0, pen, background); stream = canvas.captureStream(30)
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 }), chunks: Blob[] = []
      let recordingFailed = false
      const finished = new Promise<void>(resolve => { recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }; recorder.onstop = () => resolve(); recorder.onerror = () => { recordingFailed = true; resolve() } })
      recorder.start(250); const start = performance.now()
      await new Promise<void>(resolve => { function tick(now: number) { const elapsed = Math.min(total, (now-start)/1000); paint(canvas!, items, imagesRef.current, null, elapsed, pen, background); if (cancel.current || recordingFailed || elapsed >= total) { resolve(); return }; requestAnimationFrame(tick) }; requestAnimationFrame(tick) })
      if (recorder.state !== 'inactive') recorder.stop(); await finished
      if (cancel.current) return
      if (recordingFailed) throw new Error('视频录制失败，请重试。')
      const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer()); const result = await window.canvasApi.saveVideo(bytes); if (!result.ok) setError(result.error); else if (result.value) setError(`视频已保存：${result.value}`)
    } catch (e) { setError(e instanceof Error ? e.message : '导出失败，请重试。') } finally { stream?.getTracks().forEach(track => track.stop()); setExporting(false); setTime(null); repaint() }
  }
  if (restoring) return <section className="wb-canvas-page"><div className="wb-route-loading" role="status">正在打开画布工程…</div></section>
  const activeRecordForProject = (id: string | null) => id ? generationRecords.find(record => record.active && (record.projectId === id || record.targetProjectId === id)) : undefined
  const queuedForProject = (id: string) => queuedProjects.find(task => task.projectId === id)
  const pendingProjects = queuedProjects.filter(task => !task.projectId || !projects.some(project => project.id === task.projectId))
  const query = projectQuery.trim().toLocaleLowerCase()
  const visibleProjects = projects.filter(project => project.name.toLocaleLowerCase().includes(query)).sort((a, b) => projectSort === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b.updatedAt.localeCompare(a.updatedAt))
  const visiblePendingProjects = pendingProjects.filter(task => task.title.toLocaleLowerCase().includes(query))
  const generationDialog = <Dialog open={generateDialog} onOpenChange={value => { if (!loading) setGenerateDialog(value) }}>
    <DialogContent showCloseButton={!loading} className="wb-generate-dialog">
      <DialogHeader className="wb-generate-header">
        <span className="wb-generate-icon" aria-hidden="true"><Sparkles/></span>
        <div><DialogTitle>AI 生成画布</DialogTitle><DialogDescription>生成将替换当前工程的所有画布。替换前会自动创建包含素材和配音的工程副本。</DialogDescription></div>
      </DialogHeader>
      <div className="wb-generate-body">
        <div className="wb-generate-label"><label htmlFor="canvas-generate-topic">主题或文案</label><span aria-hidden="true">{generateTopic.length} / 25,000</span></div>
        <Textarea id="canvas-generate-topic" className="wb-generate-input focus-visible:ring-0" maxLength={25000} rows={7} value={generateTopic} disabled={loading} onChange={event => setGenerateTopic(event.target.value)} placeholder="描述你想创作的内容，或粘贴已有文案…"/>
        <div className="wb-generate-image-option"><div><label htmlFor="canvas-generate-images">生成图片素材</label><p id="canvas-generate-images-hint">关闭后保留图片占位，可稍后逐张生成。</p></div><Switch id="canvas-generate-images" checked={generateImages} disabled={loading} onCheckedChange={setGenerateImages} aria-describedby="canvas-generate-images-hint"/></div>
      </div>
      <DialogFooter className="wb-generate-actions"><Button variant="outline" disabled={loading || generationCancelling} onClick={() => setGenerateDialog(false)}>取消</Button><Button disabled={loading || !generateTopic.trim()} onClick={() => void generateProject()}><Sparkles aria-hidden="true"/>{loading ? '正在生成…' : '生成画布'}</Button></DialogFooter>
      {loading && <div className="wb-generation-overlay"><CanvasGenerationProgress progress={generationProgress} cancelling={generationCancelling}/><Button autoFocus variant="outline" size="sm" className="wb-generation-stop" disabled={generationCancelling} onClick={() => { setGenerationCancelling(true); void window.canvasApi.cancelGeneration().then(result => { if (!result.ok) { setError(result.error); setGenerationCancelling(false) } }).catch(() => { setError('无法取消生成，请重试。'); setGenerationCancelling(false) }) }}>{generationCancelling ? '正在取消…' : '取消'}</Button></div>}
    </DialogContent>
  </Dialog>
  if (!editorOpen) return <section className="wb-canvas-page"><header className="wb-canvas-header"><div className="wb-canvas-brand"><span className="wb-canvas-brandmark"><Sparkles aria-hidden="true"/></span><strong>灵稿 AI</strong><span className="wb-canvas-divider"/><span className="wb-canvas-breadcrumb">白板动画 /</span><h1>画布工作台</h1></div></header><main className="wb-library"><div className="wb-library-heading"><div><h2>画布工程</h2><p>管理和编辑你的画布工程</p></div><div className="flex gap-2"><Button type="button" variant="outline" disabled={saving || projectsLoading || loading || libraryRefreshing} onClick={() => void refreshLibrary()}><RefreshCw aria-hidden="true" className={libraryRefreshing ? "motion-safe:animate-spin" : undefined}/>{libraryRefreshing ? "刷新中…" : "刷新"}</Button><Button variant="outline" disabled={projectActionBusy || saving || projectsLoading || loading} onClick={() => void importProject()}>导入工程</Button><Button disabled={saving || projectsLoading || loading} onClick={() => void newProject()}><Plus aria-hidden="true"/>{saving ? '正在新建…' : '新建工程'}</Button></div></div><div className="wb-library-subheading"><h3>我的工程</h3><span>{projectsLoading ? '正在加载…' : `${projects.length + pendingProjects.length} 个工程`}</span></div><div className="wb-library-filters"><label><span className="sr-only">搜索工程</span><input type="search" value={projectQuery} onChange={event => setProjectQuery(event.target.value)} placeholder="搜索工程…"/></label><label><span className="sr-only">工程排序</span><select value={projectSort} onChange={event => setProjectSort(event.target.value === 'name' ? 'name' : 'updated')}><option value="updated">最近更新</option><option value="name">名称排序</option></select></label></div>{projectsLoading ? <p className="wb-library-empty" role="status">正在加载工程…</p> : projectsFailed ? <div className="wb-library-empty"><p>工程列表加载失败。</p><Button variant="outline" onClick={() => void refreshProjects()}>重试</Button></div> : projects.length === 0 && pendingProjects.length === 0 ? <div className="wb-library-empty"><Shapes aria-hidden="true"/><strong>还没有画布工程</strong><p>新建工程，开始制作画布。</p><Button disabled={saving} onClick={() => void newProject()}><Plus aria-hidden="true"/>新建工程</Button></div> : visibleProjects.length === 0 && visiblePendingProjects.length === 0 ? <p className="wb-library-empty">没有找到匹配的工程。</p> : <div className="wb-library-grid">{visiblePendingProjects.map(task => <div className="wb-library-card wb-library-card-pending" key={task.id} role="status"><span className="wb-library-cover"><Shapes aria-hidden="true"/></span><span className="wb-library-card-body"><strong title={task.title}>{task.title}</strong>{task.status === 'queued' ? <span>待生成</span> : <><span className="wb-project-generating"><LoaderCircle aria-hidden="true"/>AI 生成中</span><CanvasProjectProgress progress={task.progress}/></>}</span></div>)}{visibleProjects.map(project => <CanvasProjectCard key={project.id} name={project.name} disabled={projectActionBusy || saving || Boolean(queuedForProject(project.id) || activeRecordForProject(project.id))} onCopy={() => void projectAction(project.id, 'copy')} onExport={() => void exportProject(project.id)} onDelete={() => setDeleteProject(project)}><button type="button" className="wb-library-card" disabled={saving || Boolean(queuedForProject(project.id) || activeRecordForProject(project.id))} onClick={() => void openProject(project.id)}><CanvasProjectThumbnail id={project.id} updatedAt={project.updatedAt}/><span className="wb-library-card-body"><strong title={project.name}>{project.name}</strong>{queuedForProject(project.id)?.status === 'queued' ? <span>待生成</span> : queuedForProject(project.id) || activeRecordForProject(project.id) ? <><span className="wb-project-generating"><LoaderCircle aria-hidden="true"/>AI 生成中</span><CanvasProjectProgress progress={queuedForProject(project.id)?.progress ?? activeRecordForProject(project.id)?.progress ?? null}/></> : <span>更新于 {new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(project.updatedAt))}</span>}</span></button></CanvasProjectCard>)}</div>}</main>{generationDialog}<AlertDialog open={deleteProject !== null} onOpenChange={open => { if (!open) setDeleteProject(null) }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除工程？</AlertDialogTitle><AlertDialogDescription>“{deleteProject?.name}”及其配音将移到废纸篓，生成记录会保留。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => { if (deleteProject) void projectAction(deleteProject.id, 'delete') }}>删除工程</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></section>
  return <section className="wb-canvas-page">
    <header className="wb-canvas-header"><TooltipProvider><div className="wb-canvas-header-context"><div className="wb-canvas-brand"><span className="wb-canvas-brandmark"><Sparkles aria-hidden="true"/></span><strong>灵稿 AI</strong><span className="wb-canvas-divider"/><span className="wb-canvas-breadcrumb">白板动画 /</span><h1>画布工作台</h1></div><div className="wb-header-project"><Tooltip><TooltipTrigger asChild><span className="wb-header-tooltip"><Button size="icon-sm" variant="ghost" disabled={loading || exporting || saving} onClick={() => dirty ? setConfirmReturn(true) : returnToLibrary()} aria-label="返回工程列表"><ArrowLeft aria-hidden="true"/></Button></span></TooltipTrigger><TooltipContent>返回工程列表</TooltipContent></Tooltip><span className="wb-header-project-divider" aria-hidden="true"/><strong className="wb-header-project-name" title={projectName}>{projectName}</strong><Tooltip><TooltipTrigger asChild><span className="wb-header-tooltip"><Button size="icon-sm" variant="ghost" disabled={loading || exporting || saving} onClick={() => { setProjectSettingsTab('general'); setProjectDialog(true) }} aria-label="工程设置"><Settings2 aria-hidden="true"/></Button></span></TooltipTrigger><TooltipContent>工程设置</TooltipContent></Tooltip></div></div><div className="wb-canvas-header-actions">{autoSaveBlocked && <span className="wb-autosave-error" role="status">自动保存失败，请手动保存</span>}{(generateWarnings.length > 0 || generationReview) && <Button size="sm" variant="outline" onClick={() => setResultOpen(true)}>生成结果</Button>}{resumeRecordId && <Button size="sm" variant="outline" disabled={dirty || loading || saving || exporting} onClick={() => void resumeProjectGeneration()} title={dirty ? '请先保存工程' : '继续生成缺失的图片和配音'}>继续生成</Button>}<Tooltip><TooltipTrigger asChild><span className="wb-header-tooltip"><Button className="wb-header-ai" size="icon-sm" variant="outline" disabled={!projectId || !revision || dirty || loading || exporting || saving} onClick={() => { setError(''); setGenerateDialog(true) }} aria-label="AI 生成画布"><Sparkles aria-hidden="true"/></Button></span></TooltipTrigger><TooltipContent>{dirty ? '请先保存工程' : 'AI 生成画布'}</TooltipContent></Tooltip><Tooltip><TooltipTrigger asChild><span className="wb-header-tooltip"><Button size="icon-sm" variant="outline" disabled={loading || exporting || saving} onClick={() => void saveProject()} aria-label="保存工程"><Save aria-hidden="true"/></Button></span></TooltipTrigger><TooltipContent>保存工程</TooltipContent></Tooltip><Tooltip><TooltipTrigger asChild><span className="wb-header-tooltip"><Button size="icon-sm" variant="outline" disabled={!projectId || loading || exporting || saving} onClick={() => { setLaunchExport(false); setPlaybackScope('all') }} aria-label="预览整个工程"><Play aria-hidden="true"/></Button></span></TooltipTrigger><TooltipContent>预览整个工程</TooltipContent></Tooltip>{exporting && !playbackScope ? <Tooltip><TooltipTrigger asChild><Button size="icon-sm" variant="outline" onClick={() => { cancel.current = true }} aria-label="取消导出"><X aria-hidden="true"/></Button></TooltipTrigger><TooltipContent>取消导出</TooltipContent></Tooltip> : <Tooltip><TooltipTrigger asChild><span className="wb-header-tooltip"><Button size="icon-sm" disabled={!projectId || loading || exporting || saving} onClick={() => { setLaunchExport(true); setPlaybackScope('all') }} aria-label="导出视频"><Download aria-hidden="true"/></Button></span></TooltipTrigger><TooltipContent>导出视频</TooltipContent></Tooltip>}<DropdownMenu><Tooltip><TooltipTrigger asChild><span className="wb-header-tooltip"><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="更多导出操作" disabled={loading || exporting || saving}><MoreHorizontal aria-hidden="true"/></Button></DropdownMenuTrigger></span></TooltipTrigger><TooltipContent>更多导出操作</TooltipContent></Tooltip><DropdownMenuContent align="end"><DropdownMenuItem disabled={!items.length} onSelect={() => void exportVideo()}>导出当前画布（无声 WebM）</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div></TooltipProvider></header>
    {generationDialog}
    <CanvasGenerationResult open={resultOpen} onOpenChange={setResultOpen} warnings={generateWarnings} review={generationReview}/>
    {missingImages.length > 0 && <section className="wb-canvas-notice" aria-label="缺失的图片" role="status"><strong>有 {missingImages.length} 张图片缺失或损坏</strong><p>原引用已保留。请选择替代图片重新关联，相关画布和素材会一起更新。</p><ul>{missingImages.map(({ reference, labels }) => <li key={reference}><span>{labels.join('、')}</span> <Button type="button" variant="outline" size="sm" disabled={loading || saving || exporting} onClick={() => void repairImage(reference)}>重新关联</Button></li>)}</ul></section>}

    <div className={`wb-canvas-workspace ${materialsOpen ? "" : "materials-collapsed"} ${propertiesOpen ? "" : "properties-collapsed"}`} style={{ gridTemplateColumns: `var(--wb-rail-width) ${materialsOpen ? `min(${materialWidth}px, 26vw)` : "0px"} minmax(220px, 1fr) ${propertiesOpen ? `min(${inspectorWidth}px, 26vw)` : "0px"}` }}>
      <nav className="wb-canvas-rail" aria-label="画布工具">{([{ id: 'materials', label: '素材', icon: Shapes }, { id: 'layouts', label: '布局', icon: LayoutTemplate }, { id: 'text', label: '文字', icon: Type }, { id: 'image', label: '图片', icon: ImageIcon }, { id: 'background', label: '背景', icon: Palette }, { id: 'ai', label: 'AI 生成', icon: Sparkles }, { id: 'mine', label: '我的素材', icon: FolderHeart }] as const).map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setMaterialsOpen(true); if (id === 'background') { setSelected(null); setRightTab('properties'); setPropertiesOpen(true) } }}><Icon aria-hidden="true"/><span>{label}</span></button>)}</nav>
      <aside id="canvas-materials-panel" className="wb-canvas-sidebar wb-canvas-materials" hidden={!materialsOpen}><div className="wb-canvas-panel-head"><h2>{({ materials: '素材', layouts: '布局模板', text: '文字', image: '图片', background: '背景', ai: 'AI 生成', mine: '我的素材' } as const)[tab]}</h2></div>
        <div hidden={tab === 'layouts' || tab === 'text' || tab === 'ai' || tab === 'background'}><WhiteboardBuiltinPicker panel={tab === 'image' || tab === 'background' || tab === 'mine' ? tab : 'materials'} disabled={loading || exporting} assets={assets} background={background.color} onBackground={color => changeBackground({ color, image: null, name: '' })} onAdd={id => add('vector', id)} onBasic={kind => add(kind)} onText={(text, color) => add('text', undefined, { text, color: '#30343b', decoration: color, size: 44, w: .4, h: .16 })} onAsset={(asset, original) => add('image', original ? asset.original : asset.image)} onImport={() => void importImage()}/></div>
        {tab === 'layouts' && <div className="wb-canvas-panel-body wb-template-library"><p>AI 生成时根据内容选择，图片按原比例适配。</p><div className="wb-template-grid">{canvasImageLayoutTemplates.map(template => <section className="wb-template-example" key={template.id} aria-label={template.label}><svg className={ratio === 'vertical' ? 'is-vertical' : undefined} viewBox="0 0 1920 1080" preserveAspectRatio="none" aria-hidden="true">{Array.from({ length: template.count }, (_, index) => { const box = canvasImageLayoutCell(template.id, index, ratio === 'vertical'); return <rect key={index} x={box.x} y={box.y} width={box.w} height={box.h} rx="24"/> })}</svg><strong>{template.label}</strong><span>{template.description}</span></section>)}</div></div>}
        {tab === 'background' && <WhiteboardBackgroundPanel background={background} disabled={loading || exporting} onChange={patch => { setSelected(null); changeBackground(patch) }} onSelect={asset => { setSelected(null); void selectBackground(asset) }} onPreset={kind => { setSelected(null); void selectPreset(kind) }} onApplyWoodToAll={() => void applyWoodToAll()}/>}
        {tab === 'text' && <div className="wb-canvas-panel-body wb-canvas-text-panel"><CanvasTextLibrary disabled={loading || exporting} onAdd={style => { add('text', undefined, style); setRightTab('properties'); setPropertiesOpen(true) }}/></div>}{tab === 'ai' && <div className="wb-canvas-panel-body"><label htmlFor="canvas-prompt">描述你想要的素材</label><Textarea id="canvas-prompt" rows={4} maxLength={300} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="例如：背着书包向前走的人，手绘插画风格…"/><p className="wb-canvas-hint">使用当前图片模型，可能产生费用。请检查图片及素材许可。</p><Button className="wb-canvas-generate" disabled={loading || exporting || !prompt.trim()} onClick={() => void generate()}><Sparkles aria-hidden="true"/>{loading ? '正在生成…' : '生成素材'}</Button>{candidate && <div className="wb-canvas-candidate"><div className="wb-canvas-section-title"><h3>生成结果</h3><span>可继续编辑</span></div><div className="wb-canvas-candidate-image"><img src={candidate.image} width={200} height={160} alt={candidate.name}/></div><p className="wb-canvas-hint">{candidate.name}</p><Button className="wb-canvas-generate" disabled={exporting} onClick={() => add('image', candidate.image)}>放入画布</Button>{(candidate.backgroundRemoved || candidate.original !== candidate.image) && <Button className="wb-canvas-generate" variant="outline" disabled={exporting} onClick={() => add('image', candidate.original)}>放入原图</Button>}</div>}{usage.length > 0 && <details className="wb-canvas-usage"><summary>图片模型用量</summary>{usage.map((u, i) => <p key={i}>{u.name} · {u.model} · {u.status}<br/>输入 {u.usage?.inputTokens ?? '未提供'} / 输出 {u.usage?.outputTokens ?? '未提供'} / 合计 {u.usage?.totalTokens ?? '未提供'}</p>)}</details>}</div>}
      </aside>
      {materialsOpen && <CanvasPanelSplitter label="调整素材面板宽度" value={materialWidth} min={160} max={420} orientation="vertical" onChange={setMaterialWidth}/>}<div className="wb-canvas-main"><div className="wb-canvas-toolbar"><Button size="icon-sm" variant="ghost" aria-label={materialsOpen ? '收起素材面板' : '展开素材面板'} title={materialsOpen ? '收起素材面板' : '展开素材面板'} aria-controls="canvas-materials-panel" aria-expanded={materialsOpen} onClick={() => setMaterialsOpen(value => !value)}>{materialsOpen ? <PanelLeftClose aria-hidden="true"/> : <PanelLeftOpen aria-hidden="true"/>}</Button><strong>画布</strong><Button size="icon-sm" variant="ghost" aria-label="撤销" title="撤销" disabled={!history.length || exporting} onClick={() => { const old = history.at(-1); if (old) { setFuture(v => [...v, { items, background, holdSeconds: panels[activePanel].holdSeconds }]); setItems(old.items); setBackground(old.background); setPanels(panels => panels.map((panel, index) => index === activePanel ? { ...panel, holdSeconds: old.holdSeconds } : panel)); setHistory(v => v.slice(0,-1)); setSelected(null); setTime(null) } }}><Undo2/></Button><Button size="icon-sm" variant="ghost" aria-label="重做" title="重做" disabled={!future.length || exporting} onClick={() => { const next = future.at(-1); if (next) { setHistory(v => [...v, { items, background, holdSeconds: panels[activePanel].holdSeconds }]); setItems(next.items); setBackground(next.background); setPanels(panels => panels.map((panel, index) => index === activePanel ? { ...panel, holdSeconds: next.holdSeconds } : panel)); setFuture(v => v.slice(0,-1)); setSelected(null); setTime(null) } }}><Redo2/></Button><span className="wb-canvas-toolbar-spacer"/><div className="wb-canvas-zoom"><button type="button" aria-label="缩小画布" disabled={zoom <= 60 || exporting} onClick={() => setZoom(v => Math.max(60, v - 10))}><Minus aria-hidden="true"/></button><span>{zoom}%</span><button type="button" aria-label="放大画布" disabled={zoom >= 120 || exporting} onClick={() => setZoom(v => Math.min(120, v + 10))}><Plus aria-hidden="true"/></button></div><label><span className="sr-only">画笔</span><select value={pen} disabled={exporting} onChange={e => { const v = e.target.value; if (v === 'pencil' || v === 'marker' || v === 'fountain' || v === 'none') setPen(v) }}><option value="pencil">铅笔</option><option value="marker">马克笔</option><option value="fountain">钢笔</option><option value="none">不显示画笔</option></select></label><label><span className="sr-only">画布比例</span><select value={ratio} disabled={exporting} onChange={e => { setRatio(e.target.value === 'vertical' ? 'vertical' : 'landscape'); setTime(null) }}><option value="landscape">横屏 16:9</option><option value="vertical">竖屏 9:16</option></select></label><Button size="icon-sm" variant="ghost" aria-label={propertiesOpen ? '收起属性面板' : '展开属性面板'} title={propertiesOpen ? '收起属性面板' : '展开属性面板'} aria-controls="canvas-properties-panel" aria-expanded={propertiesOpen} onClick={() => setPropertiesOpen(value => !value)}>{propertiesOpen ? <PanelRightClose aria-hidden="true"/> : <PanelRightOpen aria-hidden="true"/>}</Button></div><div className="wb-canvas-stage"><div className={`wb-canvas-frame ${ratio === 'vertical' ? 'vertical' : ''}`} data-zoomed={zoom > 100 ? "true" : undefined} style={{ width: `${ratio === 'vertical' ? 52 * zoom / 100 : zoom}%`, maxWidth: `${(ratio === 'vertical' ? 430 : 1100) * zoom / 100}px` }}><div className="wb-canvas-frame-label"><strong>{panels[activePanel].name}</strong><span>{ratio === 'vertical' ? '9 : 16' : '16 : 9'}</span></div><canvas ref={canvasRef} width={ratio === 'vertical' ? 720 : 1280} height={ratio === 'vertical' ? 1280 : 720} className={ratio === 'vertical' ? 'vertical' : ''} tabIndex={0} aria-label="白板画布，选择元素后可用方向键移动或按 Delete 删除" onPointerDown={e => { if (exporting) return; setTimelineReset(value => value + 1); setTime(null); if (adjustBackground && background.image && background.mode === 'cover') { const img = imagesRef.current.get(background.image); if (img?.naturalWidth) { const rect = coverRect(e.currentTarget.width, e.currentTarget.height, img.naturalWidth, img.naturalHeight, background.scale, background.x, background.y); checkpoint(); backgroundDrag.current = { x: e.clientX, y: e.clientY, bx: background.x, by: background.y, excessX: Math.max(0, rect.width - e.currentTarget.width), excessY: Math.max(0, rect.height - e.currentTarget.height) }; e.currentTarget.setPointerCapture(e.pointerId) }; return }; const p = point(e), bounds = e.currentTarget.getBoundingClientRect(), corner = current && !current.hidden && Math.abs(p.x-(current.x+current.w))*bounds.width < 12 && Math.abs(p.y-(current.y+current.h))*bounds.height < 12, hit = corner ? current : [...items].reverse().find(i => !i.hidden && p.x >= i.x && p.x <= i.x+i.w && p.y >= i.y && p.y <= i.y+i.h); setSelected(hit?.id ?? null); if (hit) { setRightTab('properties'); setPropertiesOpen(true); checkpoint(); drag.current = { item: hit, dx: p.x-hit.x, dy: p.y-hit.y, resize: !!corner }; dragPreview.current = null; setDraggingItem(true); e.currentTarget.setPointerCapture(e.pointerId) } }} onPointerMove={e => { if (backgroundDrag.current) { const d = backgroundDrag.current, bounds = e.currentTarget.getBoundingClientRect(), x = d.excessX ? clamp(d.bx - (e.clientX-d.x) * e.currentTarget.width / bounds.width / d.excessX) : d.bx, y = d.excessY ? clamp(d.by - (e.clientY-d.y) * e.currentTarget.height / bounds.height / d.excessY) : d.by; queueDragUpdate(() => setBackground(old => ({ ...old, x, y }))); return }; if (!drag.current) return; const d = drag.current, p = point(e); queueDragUpdate(() => { dragPreview.current = { id: d.item.id, bounds: canvasDragBounds(d.item, p, { x: d.dx, y: d.dy }, d.resize) }; repaintFrame.current() }) }} onPointerUp={finishCanvasDrag} onPointerCancel={finishCanvasDrag} onLostPointerCapture={finishCanvasDrag} onKeyDown={e => { if (drag.current || adjustBackground || !current) return; const delta = e.shiftKey ? .05 : .01; if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); checkpoint(); setItems(v => v.filter(i => i.id !== current.id)); setSelected(null) } else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) { e.preventDefault(); update({ x: clamp(current.x+(e.key === 'ArrowLeft' ? -delta : e.key === 'ArrowRight' ? delta : 0), 0, 1-current.w), y: clamp(current.y+(e.key === 'ArrowUp' ? -delta : e.key === 'ArrowDown' ? delta : 0), 0, 1-current.h) }) } }}/></div></div>{projectId && <CanvasTimelineEditor key={`${projectId}-${panels[activePanel].id}`} projectId={projectId} revision={revision ?? ""} dirty={dirty} onBusy={setLoading} data={projectData} activePanel={activePanel} selected={selected} disabled={loading || exporting || saving || playbackScope !== null} refresh={voiceRefresh} resetSignal={timelineReset} label={itemLabel} onFrame={onTimelineFrame} onTiming={onTimelineTiming} onSelect={id => { setSelected(id); setTime(null) }} onChangeItem={(id, patch) => { checkpoint(); setItems(old => old.map(item => item.id === id ? { ...item, ...patch, ...(patch.wait !== undefined ? { cueOffset: undefined } : {}) } : item)) }} onMove={(id, delta) => { checkpoint(); setItems(old => moveCanvasDrawOrder(old, id, delta).map(item => item.id === id ? { ...item, cueOffset: undefined } : item)) }} onReorder={(id, target) => { checkpoint(); setItems(old => reorderCanvasDrawOrder(old, id, target).map(item => item.id === id ? { ...item, cueOffset: undefined } : item)) }}/>}<nav className="wb-canvas-panels" aria-label="画布面板"><div className="wb-canvas-panel-list">{panels.map((panel, index) => <button type="button" key={panel.id} aria-current={index === activePanel ? "true" : undefined} disabled={loading || exporting} draggable={!loading && !exporting} onDragStart={event => { draggedPanel.current = index; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(index)) }} onDragOver={event => { if (draggedPanel.current !== null) { event.preventDefault(); event.dataTransfer.dropEffect = "move" } }} onDrop={event => { event.preventDefault(); if (draggedPanel.current !== null) movePanel(draggedPanel.current, index); draggedPanel.current = null }} onDragEnd={() => { draggedPanel.current = null }} onClick={() => switchPanel(index)}><CanvasThumbnail items={index === activePanel ? items : panel.items} background={index === activePanel ? background : panel.background} ratio={index === activePanel ? ratio : panel.ratio} images={imagesRef.current} imageVersion={imageVersion}/><span>{panel.name}</span></button>)}</div><DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="当前画布操作" disabled={loading || exporting}><MoreHorizontal aria-hidden="true"/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem disabled={activePanel === 0} onSelect={() => movePanel(activePanel, activePanel - 1)}>画布左移</DropdownMenuItem><DropdownMenuItem disabled={activePanel === panels.length - 1} onSelect={() => movePanel(activePanel, activePanel + 1)}>画布右移</DropdownMenuItem><DropdownMenuItem disabled={panels.length >= 100} onSelect={() => switchPanel(panels.length, 'copy')}>复制当前画布</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem variant="destructive" disabled={panels.length <= 1} onSelect={requestDeletePanel}>删除当前画布</DropdownMenuItem></DropdownMenuContent></DropdownMenu><Button className="wb-canvas-add-panel" size="icon-sm" variant="outline" aria-label="新建画布" title="新建画布" disabled={loading || exporting || panels.length >= 100} onClick={() => switchPanel(panels.length, 'empty')}><Plus aria-hidden="true"/></Button></nav></div>
      {propertiesOpen && <CanvasPanelSplitter label="调整属性面板宽度" value={inspectorWidth} min={160} max={420} orientation="vertical" direction={-1} onChange={setInspectorWidth}/>}<aside id="canvas-properties-panel" className="wb-canvas-sidebar wb-canvas-properties" hidden={!propertiesOpen}><fieldset disabled={exporting}><Tabs.Root value={rightTab} onValueChange={value => { if (value === 'properties' || value === 'narration' || value === 'subtitles') setRightTab(value) }} className="wb-inspector"><Tabs.List className="wb-inspector-tabs" aria-label="画布设置"><Tabs.Trigger value="properties">属性</Tabs.Trigger><Tabs.Trigger value="narration">旁白</Tabs.Trigger><Tabs.Trigger value="subtitles">字幕</Tabs.Trigger></Tabs.List><Tabs.Content value="properties" className="wb-inspector-content">{tab === 'background' && !current ? <WhiteboardBackgroundProperties background={background} assets={assets} disabled={loading || exporting} loading={loading} candidate={backgroundCandidate} usage={backgroundUsage} adjusting={adjustBackground} onAdjusting={setAdjustBackground} onChange={changeBackground} onSelect={asset => void selectBackground(asset)} onImport={() => void importBackground()} onGenerate={description => void generateBackground(description)}/> : <><h2>属性</h2><p className="wb-canvas-panel-sub">调整画布中的元素</p>{!current ? <p>选择画布中的元素以调整属性。</p> : <><div className="wb-canvas-property-title"><h3>{kinds[current.kind]}</h3><Button variant="ghost" size="icon-sm" aria-label="删除元素" disabled={exporting} onClick={() => { checkpoint(); setItems(v => v.filter(i => i.id !== current.id)); setSelected(null) }}><Trash2/></Button></div>{current.kind === 'vector' && <p>内置路径素材 · 支持描线</p>}{current.kind === 'image' && <>{current.pendingDescription ? <><p>图片待生成：{current.pendingDescription}</p><Button type="button" size="sm" disabled={loading || exporting} onClick={() => void retryPendingSticker(current.id)}>重新生成图片</Button></> : <p>PNG 图片 · 擦出效果</p>}</>}{current.kind === 'text' && <CanvasTextProperties key={current.id} value={current} update={update} checkpoint={checkpoint}/>}{current.kind !== 'image' && current.kind !== 'vector' && current.kind !== 'text' && <><label htmlFor="canvas-color">颜色</label><input id="canvas-color" type="color" value={current.color} onChange={e => update({ color: e.target.value })}/><label htmlFor="canvas-line-width">线宽</label><input id="canvas-line-width" type="number" min="1" max="12" value={current.lineWidth} onChange={e => update({ lineWidth: clamp(Number(e.target.value), 1, 12) })}/></>}{(current.kind === 'line' || current.kind === 'arrow') && <><label htmlFor="canvas-line-style">线条样式</label><select id="canvas-line-style" value={current.strokeStyle ?? 'solid'} onChange={event => update({ strokeStyle: event.target.value === 'dashed' ? 'dashed' : 'solid' })}><option value="solid">实线</option><option value="dashed">虚线</option></select><label htmlFor="canvas-line-path">路径</label><select id="canvas-line-path" value={(current.points?.length ?? 0) > 2 ? 'elbow' : 'straight'} onChange={event => { const points = current.points ?? [[0, .5], [1, .5]]; const start = points[0], end = points[points.length - 1]; update({ points: event.target.value === 'elbow' ? [start, [end[0], start[1]], end] : [start, end] }) }}><option value="straight">直线</option><option value="elbow">折线</option></select><div className="wb-canvas-fields">{([0, 1] as const).flatMap(index => ([0, 1] as const).map(axis => { const points = current.points ?? [[0, .5], [1, .5]], pointIndex = index === 0 ? 0 : points.length - 1; return <label key={`${index}-${axis}`}>{index === 0 ? '起点' : '终点'}{axis === 0 ? '横向' : '纵向'}（元素内 %）<input type="number" min="0" max="100" value={Math.round(points[pointIndex][axis] * 100)} onChange={event => { const next = points.map(point => [...point] as [number, number]); next[pointIndex][axis] = clamp(Number(event.target.value) / 100); if (next.length === 3) next[1] = [next[2][0], next[0][1]]; update({ points: next }) }}/></label> }))}</div>{current.points && current.points.length > 2 && <div className="wb-canvas-fields">{current.points.slice(1, -1).flatMap((point, offset) => ([0, 1] as const).map(axis => <label key={`${offset}-${axis}`}>转折点 {offset + 1} {axis === 0 ? '横向' : '纵向'}（元素内 %）<input type="number" min="0" max="100" value={Math.round(point[axis] * 100)} onChange={event => { const next = current.points?.map(value => [...value] as [number, number]); if (next) { next[offset + 1][axis] = clamp(Number(event.target.value) / 100); update({ points: next }) } }}/></label>))}</div>}</>}{(current.kind === 'rect' || current.kind === 'circle') && <><label htmlFor="canvas-fill-enabled"><input id="canvas-fill-enabled" type="checkbox" checked={!!current.fillColor} onChange={event => update({ fillColor: event.target.checked ? '#e9ecef' : undefined })}/> 填充颜色</label>{current.fillColor && <input type="color" aria-label="填充颜色" value={current.fillColor} onChange={event => update({ fillColor: event.target.value })}/>}{current.fillColor && <><label htmlFor="canvas-fill-style">填充样式</label><select id="canvas-fill-style" value={current.fillStyle ?? 'solid'} onChange={event => update({ fillStyle: event.target.value === 'hachure' ? 'hachure' : 'solid' })}><option value="solid">纯色</option><option value="hachure">线条</option></select></>}{current.kind === 'rect' && <label><input type="checkbox" checked={!!current.rounded} onChange={event => update({ rounded: event.target.checked })}/> 圆角</label>}</>}<label htmlFor="canvas-opacity">不透明度（%）</label><input id="canvas-opacity" type="number" min="0" max="100" value={Math.round((current.opacity ?? 1) * 100)} onChange={event => update({ opacity: clamp(Number(event.target.value) / 100) })}/><div className="wb-canvas-fields">{(['x','y','w','h'] as const).map((key, i) => <label key={key}>{['水平位置 %','垂直位置 %','宽度 %','高度 %'][i]}<input type="number" min={key === 'w' || key === 'h' ? 3 : 0} max={100} value={Math.round(current[key]*100)} onChange={e => { const n = clamp(Number(e.target.value)/100, key === 'w' || key === 'h' ? .03 : 0, key === 'x' ? 1-current.w : key === 'y' ? 1-current.h : key === 'w' ? 1-current.x : 1-current.y); update({ [key]: n }) }}/></label>)}</div><section className="wb-draw-settings"><h3>绘制设置</h3><label htmlFor="canvas-hide-at">播放时消失（秒）</label><input id="canvas-hide-at" type="number" min="0" max="86400" step="0.1" placeholder="留空表示一直显示" value={current.hideAt ?? ""} onChange={event => { const value = event.currentTarget.value; update({ hideAt: value === "" ? undefined : clamp(Number(value), 0, 86400) }) }}/><p>从本画布开始播放时计时；留空则显示到画布结束。</p><label htmlFor="canvas-wait">绘制前等待（秒）</label><input id="canvas-wait" type="number" min="0" max="60" step="0.1" value={currentTiming?.wait ?? 0} onChange={e => { if (e.target.value !== '') update({ wait: clamp(Number(e.target.value), 0, 60), duration: clamp(Number(((currentTiming?.end ?? current.duration) - (currentTiming?.start ?? 0)).toFixed(2)), .1, 12) }) }}/><label htmlFor="canvas-duration">绘制时长（秒）</label><input id="canvas-duration" type="number" min="0.1" max="12" step="0.1" value={Number(((currentTiming?.end ?? current.duration) - (currentTiming?.start ?? 0)).toFixed(2))} onChange={e => update({ duration: clamp(Number(e.target.value), .1, 12), wait: clamp(currentTiming?.wait ?? 0, 0, 60) })}/>{currentTiming && <p>预计 {currentTiming.start.toFixed(1)} 秒开始 · {currentTiming.end.toFixed(1)} 秒结束</p>}</section></>}</>}</Tabs.Content><Tabs.Content value="narration" forceMount className="wb-inspector-content"><section className="wb-canvas-narration"><label htmlFor="canvas-narration">本页旁白</label><Textarea id="canvas-narration" rows={4} maxLength={10000} placeholder="输入这张画布的讲解内容…" value={panels[activePanel].narration} onBlur={() => { const panel = panels[activePanel]; if (panel.cueNarration && panel.cueNarration !== panel.narration) showMessage('旁白已修改，请检查时间轴中的绘制顺序和时长。') }} onChange={event => { const narration = event.target.value; setPanels(old => old.map((panel, index) => index === activePanel ? { ...panel, narration } : panel)) }}/></section><CanvasVoicePanel projectId={projectId} revision={revision} data={projectData} activePanel={activePanel} dirty={dirty} disabled={loading || exporting || saving} refreshToken={voiceRefresh} onGenerated={() => setVoiceRefresh(value => value + 1)} onBusy={setLoading}/>{items.length === 0 && !panels[activePanel].narration.trim() && <label className="wb-hold-field">静态画面停留（秒）<input aria-label="当前静态画面停留时间（秒）" type="number" min="0" max="60" step="0.5" value={panels[activePanel].holdSeconds} disabled={loading || exporting} onChange={event => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value)) setPanels(old => old.map((panel, index) => index === activePanel ? { ...panel, holdSeconds: clamp(value, 0, 60) } : panel)) }}/></label>}</Tabs.Content><Tabs.Content value="subtitles" className="wb-inspector-content"><CanvasSubtitleSettings value={subtitles} onChange={setSubtitles} showPreviewHint/></Tabs.Content></Tabs.Root><CanvasPanelSplitter label="调整图层面板高度" value={layerShare} min={20} max={70} orientation="horizontal" direction={-1} percent onChange={setLayerShare}/><section className="wb-draw-order wb-layers-panel" style={{ flexBasis: `${layerShare}%` }} aria-labelledby="canvas-layers-title"><h2 id="canvas-layers-title">图层</h2>{selectedLayers.length > 0 && <div className="wb-layer-batch" aria-label="批量对齐"><span>已选择 {selectedLayers.length} 个图层</span><Button type="button" size="sm" variant="outline" disabled={selectedLayers.length < 2} onClick={() => alignLayers('left')}>左对齐</Button><Button type="button" size="sm" variant="outline" disabled={selectedLayers.length < 2} onClick={() => alignLayers('center')}>水平居中</Button><Button type="button" size="sm" variant="outline" disabled={selectedLayers.length < 2} onClick={() => alignLayers('top')}>顶对齐</Button><Button type="button" size="sm" variant="outline" disabled={selectedLayers.length < 2} onClick={() => alignLayers('middle')}>垂直居中</Button><span>可用 ⌘/Ctrl+C、V 复制粘贴</span></div>}<div className="wb-layers-content">{items.length ? <><p className="wb-panel-hint">列表上方的图层显示在前面</p><ol>{[...items].reverse().map((item, index) => <li key={item.id}><input type="checkbox" aria-label={`多选图层 ${itemLabel(item)}`} checked={selectedLayers.includes(item.id)} onChange={event => { const checked = event.currentTarget.checked; setSelectedLayers(old => checked ? [...old, item.id] : old.filter(id => id !== item.id)) }}/><button type="button" className="wb-draw-select" aria-pressed={selected === item.id} onClick={() => selectListItem(item.id)}><span>{index + 1}</span><span>{itemLabel(item)}</span></button><Button variant="ghost" size="icon-sm" aria-label={`${item.hidden ? "显示" : "隐藏"}图层 ${itemLabel(item)}`} title={item.hidden ? "显示图层" : "隐藏图层"} aria-pressed={!!item.hidden} onClick={() => { checkpoint(); setItems(old => old.map(value => value.id === item.id ? { ...value, hidden: !value.hidden } : value)); if (!item.hidden && selected === item.id) setSelected(null) }}>{item.hidden ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}</Button><Button variant="ghost" size="icon-sm" aria-label={`上移图层 ${itemLabel(item)}`} title="上移一层" disabled={index === 0} onClick={() => moveLayer(item.id, 1)}><ChevronUp aria-hidden="true"/></Button><Button variant="ghost" size="icon-sm" aria-label={`下移图层 ${itemLabel(item)}`} title="下移一层" disabled={index === items.length - 1} onClick={() => moveLayer(item.id, -1)}><ChevronDown aria-hidden="true"/></Button></li>)}</ol></> : <p>添加元素后可在这里管理图层。</p>}</div></section></fieldset></aside>
    </div>{projectId && revision && <CanvasPlaybackDialog open={playbackScope !== null} onOpenChange={value => { if (!value) setPlaybackScope(null) }} projectId={projectId} revision={revision} data={projectData} dirty={dirty} scope={playbackScope ?? 'all'} autoExport={launchExport} images={imagesRef.current} paint={paintPlayback} onBusy={setExporting}/>}<Dialog open={projectDialog} onOpenChange={setProjectDialog}><DialogContent className="wb-project-dialog sm:max-w-2xl"><DialogHeader className="wb-project-dialog-header"><DialogTitle>工程设置</DialogTitle><DialogDescription>管理当前工程的名称、配音、字幕和 AI 生成配置。</DialogDescription></DialogHeader>
<Tabs.Root value={projectSettingsTab} onValueChange={setProjectSettingsTab} orientation="vertical" className="wb-project-settings"><Tabs.List className="wb-project-settings-tabs" aria-label="工程设置分类"><Tabs.Trigger value="general">基本信息</Tabs.Trigger><Tabs.Trigger value="voice">工程配音</Tabs.Trigger><Tabs.Trigger value="subtitles">字幕</Tabs.Trigger><Tabs.Trigger value="ai">AI 生成</Tabs.Trigger></Tabs.List>
<Tabs.Content value="general" className="wb-project-settings-content"><label className="wb-project-name">工程名称<input value={projectName} maxLength={80} onChange={event => setProjectName(event.target.value)} disabled={saving}/></label></Tabs.Content>
<Tabs.Content value="voice" className="wb-project-settings-content"><CanvasProjectVoiceSettings voice={voice} disabled={saving || loading || exporting} onChange={setVoice}/><CanvasVoicePanel mode="batch" projectId={projectId} revision={revision} data={projectData} activePanel={activePanel} dirty={dirty} disabled={loading || exporting || saving} refreshToken={voiceRefresh} onGenerated={() => setVoiceRefresh(value => value + 1)} onBusy={setLoading}/></Tabs.Content>
<Tabs.Content value="subtitles" className="wb-project-settings-content"><CanvasSubtitleSettings value={subtitles} onChange={setSubtitles} disabled={saving || loading || exporting}/></Tabs.Content>
<Tabs.Content value="ai" className="wb-project-settings-content">{generationUsage?.length ? <details><summary>AI 生成用量</summary><ul>{generationUsage.map((entry, index) => <li key={index}>{entry.stage === 'storyboard' ? '分镜' : '图片'} · {entry.model || '模型未提供'} · {entry.status === 'success' ? '成功' : '失败'} · 输入 {entry.inputTokens ?? '未提供'} / 输出 {entry.outputTokens ?? '未提供'} / 合计 {entry.totalTokens ?? '未提供'}</li>)}</ul></details> : null}{Object.entries(upgradeDefaultWhiteboardGenerationConfig(generationConfig)).some(([key, value]) => value !== defaultWhiteboardGenerationConfig[key as keyof WhiteboardGenerationConfig]) ? <details><summary>已有自定义生成配置</summary><p className="wb-canvas-hint">此工程的自定义配置会继续生效。</p><div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">{([{ key: 'analysis', label: '内容策划' }, { key: 'narration', label: '讲解稿作者' }, { key: 'storyboard', label: '分镜设计师' }, { key: 'review', label: '内容检查员' }] as const).map(({ key, label }) => <div key={key} className="min-w-0"><label htmlFor={`generation-config-${key}`}>{label}</label><Textarea className="max-h-40 min-w-0 resize-y [field-sizing:fixed]" id={`generation-config-${key}`} rows={4} maxLength={5000} value={generationConfig[key]} onChange={event => setGenerationConfig(old => ({ ...old, [key]: event.target.value }))}/><Button type="button" variant="ghost" size="sm" onClick={() => setGenerationConfig(old => ({ ...old, [key]: defaultWhiteboardGenerationConfig[key] }))}>恢复默认</Button></div>)}</div></details> : !generationUsage?.length ? <p className="wb-canvas-hint">生成用量将在生成后显示。</p> : null}</Tabs.Content></Tabs.Root>
<DialogFooter className="wb-project-dialog-footer"><Button variant="outline" onClick={() => setProjectDialog(false)}>关闭</Button><Button disabled={saving || !projectName.trim() || Object.values(generationConfig).some(value => !value.trim())} onClick={() => void saveProject()}>{saving ? '保存中…' : '保存工程'}</Button></DialogFooter></DialogContent></Dialog><Dialog open={confirmDeletePanel} onOpenChange={setConfirmDeletePanel}><DialogContent><DialogHeader><DialogTitle>删除当前画布？</DialogTitle><DialogDescription>画布中的内容、背景和旁白将被删除，保存工程后无法恢复。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setConfirmDeletePanel(false)}>取消</Button><Button variant="destructive" onClick={deletePanel}>删除画布</Button></DialogFooter></DialogContent></Dialog><Dialog open={confirmReturn} onOpenChange={setConfirmReturn}><DialogContent><DialogHeader><DialogTitle>返回工程列表？</DialogTitle><DialogDescription>当前工程有未保存的更改。返回后这些更改将丢失，你可以先取消并保存。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setConfirmReturn(false)}>继续编辑</Button><Button variant="destructive" onClick={() => { setConfirmReturn(false); returnToLibrary() }}>放弃更改并返回</Button></DialogFooter></DialogContent></Dialog><Dialog open={confirmExit} onOpenChange={setConfirmExit}><DialogContent><DialogHeader><DialogTitle>关闭画布？</DialogTitle><DialogDescription>当前工程有未保存的更改，关闭后这些更改将丢失。已保存的工程和导出的视频不会受影响。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setConfirmExit(false)}>继续编辑</Button><Button variant="destructive" onClick={() => { setConfirmExit(false); void closeEditor() }}>关闭画布</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
