import { randomUUID } from 'node:crypto'
import { canvasProjectDataSchema, type CanvasProjectData } from '../../../shared/canvas-project'
import type { CanvasAsset, Storyboard } from '../../../shared/whiteboard'
import { splitNarration } from '../../../shared/whiteboard-narration'
import { compileScene, describeLayoutIssues } from './scene-compiler'
import { generateCanvasAsset } from './canvas-assets'
import { generateStoryboard } from './project'
import { saveCanvasProject } from './canvas-project'

/** Convert validated scene primitives into the same editable objects used by the canvas. */
export function storyboardToCanvas(plan: Storyboard, pictures: Map<string, CanvasAsset>): { data: CanvasProjectData; warnings: string[] } {
  const warnings: string[] = [], assets = [...pictures.values()]
  const panels = plan.scenes.map((scene, si) => {
    const compiled = compileScene({ ...scene, beats: scene.beats.map((beat, bi) => {
      const asset = pictures.get(`${si}:${bi}`)
      return { ...beat, start: bi * 10, duration: 10, image: asset ? { dataURL: asset.image, width: asset.width, height: asset.height } : undefined }
    }) })
    warnings.push(...describeLayoutIssues(compiled.layoutIssues).map(message => `画布 ${si + 1}：${message}`))
    const ordered = compiled.elements.map((_, index) => index).sort((a, b) => compiled.beatOf[a] - compiled.beatOf[b] || (compiled.cueOf?.[a] ?? 0) - (compiled.cueOf?.[b] ?? 0) || a - b)
    const ranks = new Map(ordered.map((index, rank) => [index, rank]))
    const beatOffsets = scene.beats.map((_, index) => scene.beats.slice(0, index).reduce((sum, beat) => sum + beat.narration.length, 0))
    const items = compiled.elements.map((el, index) => {
      const x = Math.max(0, Math.min(.97, el.x / 1920)), y = Math.max(0, Math.min(.97, el.y / 1080))
      const w = Math.max(.03, Math.min(1 - x, el.width / 1920)), h = Math.max(.03, Math.min(1 - y, el.height / 1080))
      const kind = ({ rectangle: 'rect', ellipse: 'circle', text: 'text', image: 'image', line: 'line', arrow: 'arrow' } as const)[el.type]
      const points = el.points?.map(([px, py]): [number, number] => [Math.max(0, Math.min(1, px / (w * 1920))), Math.max(0, Math.min(1, py / (h * 1080)))])
      return { id: randomUUID(), kind, x, y, w, h, color: el.strokeColor, lineWidth: Math.max(1, Math.min(12, el.strokeWidth)), size: Math.max(12, Math.min(100, (el.fontSize ?? 44) * 1280 / 1920)), text: el.text ?? '', image: el.fileId ? compiled.files[el.fileId]?.dataURL : undefined, points, strokeStyle: el.strokeStyle === 'dashed' ? 'dashed' as const : 'solid' as const, fillColor: /^#[0-9a-f]{6}$/i.test(el.backgroundColor) ? el.backgroundColor : undefined, textAlign: el.textAlign === 'center' ? 'center' as const : 'left' as const, cueOffset: beatOffsets[compiled.beatOf[index]] + splitNarration(scene.beats[compiled.beatOf[index]].narration).slice(0, compiled.cueOf?.[index] ?? 0).join('').length, duration: kind === 'text' ? Math.max(.5, Math.min(12, (el.text?.length ?? 1) * .16)) : 1.5, drawOrder: ranks.get(index) ?? index, wait: .15 }
    })
    return { id: randomUUID(), name: scene.focus, items, background: { color: '#ffffff', image: null, name: '', mode: 'cover' as const, scale: 1, x: .5, y: .5 }, narration: scene.beats.map(beat => beat.narration).join(''), cueNarration: scene.beats.map(beat => beat.narration).join(''), holdSeconds: 2, ratio: 'landscape' as const }
  })
  return { data: canvasProjectDataSchema.parse({ version: 1, name: plan.title, panels, assets, activePanel: 0, pen: 'pencil' }), warnings }
}

const generating = new Set<string>()
export async function generateCanvasProject(root: string, topic: string) {
  if (generating.has(root)) throw new Error('白板视频：画布正在生成，请稍后重试。')
  generating.add(root)
  try {
  const { plan } = await generateStoryboard(root, topic)
  const pictures = new Map<string, CanvasAsset>(), warnings: string[] = [], failed = new Map<number, string[]>()
  for (const [si, scene] of plan.scenes.entries()) for (const [bi, beat] of scene.beats.entries()) {
    if (!beat.sticker) continue
    try { pictures.set(`${si}:${bi}`, (await generateCanvasAsset(beat.sticker)).asset) }
    catch { failed.set(si, [...(failed.get(si) ?? []), beat.sticker]); warnings.push(`画布 ${si + 1} 的第 ${bi + 1} 张图片生成失败，可在素材面板重新生成：${beat.sticker}`) }
  }
  const converted = storyboardToCanvas(plan, pictures)
  converted.data.panels.forEach((panel, index) => { const descriptions = failed.get(index); if (descriptions) panel.pendingStickers = descriptions })
  return { project: await saveCanvasProject(root, null, null, converted.data), warnings: [...warnings, ...converted.warnings] }
  } finally { generating.delete(root) }
}
