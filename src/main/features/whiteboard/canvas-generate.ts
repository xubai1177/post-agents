import { randomUUID } from 'node:crypto'
import { canvasProjectDataSchema, type CanvasProjectData } from '../../../shared/canvas-project'
import type { CanvasAsset, Storyboard } from '../../../shared/whiteboard'
import { splitNarration } from '../../../shared/whiteboard-narration'
import { compileScene, describeLayoutIssues } from './scene-compiler'
import { generateCanvasAsset } from './canvas-assets'
import { generateStoryboard } from './project'
import { saveCanvasProject } from './canvas-project'
import { generateCanvasVoice } from './canvas-voice'
import type { CanvasGenerationProgress } from '../../../shared/whiteboard'

/** Convert validated scene primitives into the same editable objects used by the canvas. */
export function storyboardToCanvas(plan: Storyboard, pictures: Map<string, CanvasAsset>): { data: CanvasProjectData; warnings: string[] } {
  const warnings: string[] = [], assets = [...pictures.values()]
  const panels = plan.scenes.map((scene, si) => {
    const compiled = compileScene({ ...scene, beats: scene.beats.map((beat, bi) => {
      const asset = pictures.get(`${si}:${bi}`)
      return { ...beat, start: bi * 10, duration: 10, image: asset ? { dataURL: asset.image, width: asset.width, height: asset.height } : beat.sticker ? { dataURL: 'data:image/png;base64,AA==', width: 1, height: 1 } : undefined }
    }) })
    warnings.push(...describeLayoutIssues(compiled.layoutIssues).map(message => `画布 ${si + 1}：${message}`))
    const ordered = compiled.elements.map((_, index) => index).sort((a, b) => compiled.beatOf[a] - compiled.beatOf[b] || (compiled.cueOf?.[a] ?? 0) - (compiled.cueOf?.[b] ?? 0) || a - b)
    const ranks = new Map(ordered.map((index, rank) => [index, rank]))
    const beatOffsets = scene.beats.map((_, index) => scene.beats.slice(0, index).reduce((sum, beat) => sum + beat.narration.length, 0))
    const items = compiled.elements.map((el, index) => {
      const x = Math.max(0, Math.min(.97, el.x / 1920)), y = Math.max(0, Math.min(.97, el.y / 1080))
      const w = Math.max(.03, Math.min(1 - x, el.width / 1920)), h = Math.max(.03, Math.min(1 - y, el.height / 1080))
      const kind = ({ rectangle: 'rect', ellipse: 'circle', text: 'text', image: 'image', line: 'line', arrow: 'arrow' } as const)[el.type]
      const path = el.points && el.points.length > 16 ? Array.from({ length: 16 }, (_, i) => el.points![Math.round(i * (el.points!.length - 1) / 15)]) : el.points
      const points = path?.map(([px, py]): [number, number] => [Math.max(0, Math.min(1, px / (w * 1920))), Math.max(0, Math.min(1, py / (h * 1080)))])
      return { id: randomUUID(), kind, x, y, w, h, color: el.strokeColor, lineWidth: Math.max(1, Math.min(12, el.strokeWidth)), size: Math.max(12, Math.min(100, (el.fontSize ?? 44) * 1280 / 1920)), text: el.text ?? '', image: el.fileId && pictures.has(`${si}:${Number(el.fileId.slice(5))}`) ? compiled.files[el.fileId]?.dataURL : undefined, pendingDescription: el.fileId && !pictures.has(`${si}:${Number(el.fileId.slice(5))}`) ? scene.beats[Number(el.fileId.slice(5))]?.sticker || undefined : undefined, points, strokeStyle: el.strokeStyle === 'dashed' ? 'dashed' as const : 'solid' as const, fillColor: /^#[0-9a-f]{6}$/i.test(el.backgroundColor) ? el.backgroundColor : undefined, fillStyle: el.fillStyle === 'hachure' ? 'hachure' as const : 'solid' as const, opacity: el.opacity / 100, rounded: !!el.roundness, textAlign: el.textAlign === 'center' ? 'center' as const : 'left' as const, cueOffset: beatOffsets[compiled.beatOf[index]] + splitNarration(scene.beats[compiled.beatOf[index]].narration).slice(0, compiled.cueOf?.[index] ?? 0).join('').length, duration: kind === 'text' ? Math.max(.5, Math.min(12, (el.text?.length ?? 1) * .16)) : 1.5, drawOrder: ranks.get(index) ?? index, wait: .15 }
    })
    return { id: randomUUID(), name: scene.focus, items, background: { color: '#ffffff', image: null, name: '', mode: 'cover' as const, scale: 1, x: .5, y: .5 }, narration: scene.beats.map(beat => beat.narration).join(''), cueNarration: scene.beats.map(beat => beat.narration).join(''), holdSeconds: 0, ratio: 'landscape' as const }
  })
  return { data: canvasProjectDataSchema.parse({ version: 1, name: plan.title, panels, assets, activePanel: 0, pen: 'pencil' }), warnings }
}

const generating = new Map<string, { cancelled: boolean }>()
export function cancelCanvasGeneration(root: string): void { const job = generating.get(root); if (job) job.cancelled = true }

type GenerationDependencies = { storyboard: typeof generateStoryboard; image: typeof generateCanvasAsset; save: typeof saveCanvasProject; voice: typeof generateCanvasVoice }
const generationDependencies: GenerationDependencies = { storyboard: generateStoryboard, image: generateCanvasAsset, save: saveCanvasProject, voice: generateCanvasVoice }
export async function generateCanvasProject(root: string, topic: string, progress: (value: CanvasGenerationProgress) => void = () => {}, deps: GenerationDependencies = generationDependencies, voice?: CanvasProjectData['voice']) {
  if (generating.has(root)) throw new Error('白板视频：画布正在生成，请稍后重试。')
  const job = { cancelled: false }; generating.set(root, job)
  try {
    progress({ phase: 'storyboard' })
    const generated = await deps.storyboard(root, topic)
    const { plan } = generated
    const usage: NonNullable<CanvasProjectData['generationUsage']> = [{ stage: 'storyboard', model: generated.model, status: 'success', inputTokens: generated.inputTokens, outputTokens: generated.outputTokens, totalTokens: generated.totalTokens, images: null }]
    if (job.cancelled) throw new Error('白板视频：已取消生成。')
    const pictures = new Map<string, CanvasAsset>(), warnings: string[] = [...(generated.warnings ?? [])]
    const pending = plan.scenes.map(scene => scene.beats.filter(beat => beat.sticker).map(beat => beat.sticker))
    let initial: ReturnType<typeof storyboardToCanvas>
    try { initial = storyboardToCanvas(plan, pictures) } catch { throw new Error('白板视频：分镜已生成，但无法转换为画布，请重试；本次模型调用可能已产生用量。') }
    initial.data.generationUsage = [...usage]
    if (voice) initial.data.voice = voice
    initial.data.panels.forEach((panel, index) => { if (pending[index].length) panel.pendingStickers = [...pending[index]] })
    let project: Awaited<ReturnType<typeof deps.save>>
    try { project = await deps.save(root, null, null, initial.data) } catch { throw new Error('白板视频：分镜已生成，但无法创建画布工程，请检查工作区空间和目录权限后重试。') }
    let layoutWarnings = initial.warnings
    const total = pending.reduce((sum, items) => sum + items.length, 0); let completed = 0
    for (const [si, scene] of plan.scenes.entries()) for (const [bi, beat] of scene.beats.entries()) {
      if (!beat.sticker || job.cancelled) continue
      progress({ phase: 'images', completed, total })
      let asset: CanvasAsset
      try { const result = await deps.image(beat.sticker); asset = result.asset; usage.push({ stage: 'image', model: result.model, status: 'success', ...result.usage }) }
      catch { usage.push({ stage: 'image', model: '', status: 'failed', inputTokens: null, outputTokens: null, totalTokens: null, images: null }); warnings.push(`画布 ${si + 1} 的图片生成失败，可在画布中重试：${beat.sticker}`); try { project = await deps.save(root, project.id, project.revision, { ...project, generationUsage: [...usage] }) } catch { warnings.push('用量记录无法保存，请检查工程。'); job.cancelled = true }; completed++; continue }
      pictures.set(`${si}:${bi}`, asset)
      let converted: ReturnType<typeof storyboardToCanvas>
      try { converted = storyboardToCanvas(plan, pictures) } catch { warnings.push('图片转换失败，已保留之前保存的画布和素材。'); job.cancelled = true; continue }
      converted.data.generationUsage = [...usage]
      converted.data.voice = project.voice
      const pos = pending[si].indexOf(beat.sticker); if (pos >= 0) pending[si].splice(pos, 1)
      converted.data.panels.forEach((panel, index) => { panel.id = project.panels[index].id; if (pending[index].length) panel.pendingStickers = [...pending[index]] })
      try { project = await deps.save(root, project.id, project.revision, converted.data); layoutWarnings = converted.warnings }
      catch { warnings.push('部分图片无法保存，已保留之前保存的画布和图片；请打开工程检查剩余素材。'); job.cancelled = true }
      completed++
    }
    if (job.cancelled) { warnings.push('生成已停止，已保存的画布和素材已保留。'); return { project, warnings } }
    const totalVoice = project.panels.filter(panel => panel.narration.trim()).length; let done = 0
    for (const panel of project.panels) {
      if (!panel.narration.trim() || job.cancelled) continue
      progress({ phase: 'voice', completed: done, total: totalVoice })
      try { await deps.voice(root, project.id, project.revision, panel.id) }
      catch { warnings.push(`画布“${panel.name}”配音生成失败，可在旁白面板重试。`) }
      done++
    }
    if (job.cancelled) warnings.push('生成已停止，已完成的画布、素材和配音已保留。')
    return { project, warnings: [...warnings, ...layoutWarnings] }
  } finally { generating.delete(root) }
}
