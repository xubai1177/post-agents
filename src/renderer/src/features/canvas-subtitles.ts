import type { CanvasProjectData } from '../../../shared/canvas-project'
import { subtitleFont } from './canvas-free-fonts'

export function drawCaption(canvas: HTMLCanvasElement, text: string, style: CanvasProjectData['subtitles']): void {
  const ctx = canvas.getContext('2d'); if (!ctx || !text) return
  const size = Math.round(canvas.width * style.fontSize / 100), lineHeight = size * 1.35, maxWidth = canvas.width * .88
  ctx.save(); ctx.font = `400 ${size}px ${JSON.stringify(style.fontFamily ?? subtitleFont)}, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  const lines: string[] = []; let line = ''
  for (const char of text) { const next = line + char; if (line && ctx.measureText(next).width > maxWidth) { lines.push(line); line = char } else line = next }
  if (line) lines.push(line)
  const width = Math.min(canvas.width * .94, Math.max(...lines.map(item => ctx.measureText(item).width)) + size * 1.2), height = lines.length * lineHeight + size * .6, bottom = canvas.height * (1 - style.bottom / 100)
  ctx.fillStyle = style.backgroundColor; ctx.globalAlpha = style.backgroundOpacity / 100; ctx.beginPath(); ctx.roundRect((canvas.width-width)/2, bottom-height, width, height, size*.3); ctx.fill(); ctx.globalAlpha = 1; ctx.fillStyle = style.color
  lines.forEach((value, index) => ctx.fillText(value, canvas.width/2, bottom-height+size*.3+lineHeight*(index+.5))); ctx.restore()
}
