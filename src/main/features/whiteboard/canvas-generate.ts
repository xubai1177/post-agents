import { whiteboardFonts, defaultWhiteboardFont } from '../../../shared/whiteboard-fonts'
import { randomUUID } from 'node:crypto'
import { canvasProjectDataSchema, defaultCanvasSubtitles, type CanvasProject, type CanvasProjectData } from '../../../shared/canvas-project'
import { lightWoodBackground } from '../../../shared/wood-background'
import type { CanvasAsset, Storyboard } from '../../../shared/whiteboard'
import { splitNarration } from '../../../shared/whiteboard-narration'
import { upgradeDefaultWhiteboardGenerationConfig } from '../../../shared/whiteboard-generation'
import { compileScene, describeLayoutIssues } from './scene-compiler'
import { generateCanvasAsset } from './canvas-assets'
import { ImageProviderError } from '../../infrastructure/image-provider'
import { generateStoryboard } from './storyboard-generation'
import { duplicateCanvasProject, saveCanvasProject } from './canvas-project'
import { canvasVoiceStatuses, generateCanvasVoice } from './canvas-voice'
import { alignGeneratedCanvas } from './canvas-alignment'
import { runStoryboardWorkflow } from './canvas-storyboard-workflow'
import { loadGenerationRecord, newGenerationRecord, saveGenerationRecord, type CanvasGenerationRecord } from './canvas-generation-record'
import { loadCanvasProject } from './canvas-project'
import type { CanvasGenerationOptions, CanvasGenerationProgress } from '../../../shared/whiteboard'

/** Convert validated scene primitives into the same editable objects used by the canvas. */
export function storyboardToCanvas(plan: Storyboard, pictures: Map<string, CanvasAsset>, ratio: 'landscape' | 'vertical' = 'landscape'): { data: CanvasProjectData; warnings: string[] } {
  const warnings: string[] = [], assets = [...pictures.values()]
  const panels = plan.scenes.map((scene, si) => {
    const compiled = compileScene({ ...scene, beats: scene.beats.map((beat, bi) => {
      const asset = pictures.get(`${si}:${bi}`)
      return { ...beat, start: bi * 10, duration: 10, image: asset ? { dataURL: asset.image, width: asset.width, height: asset.height } : beat.sticker ? { dataURL: 'data:image/png;base64,AA==', width: 1, height: 1 } : undefined }
    }) }, ratio, { showTitle: false, canvasTypography: true })
    warnings.push(...describeLayoutIssues(compiled.layoutIssues).map(message => `画布 ${si + 1}：${message}`))
    const ordered = compiled.elements.map((_, index) => index).sort((a, b) => compiled.beatOf[a] - compiled.beatOf[b] || (compiled.cueOf?.[a] ?? 0) - (compiled.cueOf?.[b] ?? 0) || a - b)
    const ranks = new Map(ordered.map((index, rank) => [index, rank]))
    const beatOffsets = scene.beats.map((_, index) => scene.beats.slice(0, index).reduce((sum, beat) => sum + beat.narration.length, 0))
    const groups = new Map<string, string>()
    const items = compiled.elements.map((el, index) => {
      const group = compiled.groupOf[index]
      if (group && !groups.has(group)) groups.set(group, randomUUID())
      const x = Math.max(0, Math.min(.97, el.x / 1920)), y = Math.max(0, Math.min(.97, el.y / 1080))
      const w = Math.max(.03, Math.min(1 - x, el.width / 1920)), h = Math.max(.03, Math.min(1 - y, el.height / 1080))
      const kind = ({ rectangle: 'rect', ellipse: 'circle', text: 'text', image: 'image', line: 'line', arrow: 'arrow' } as const)[el.type]
      const path = el.points && el.points.length > 16 ? Array.from({ length: 16 }, (_, i) => el.points![Math.round(i * (el.points!.length - 1) / 15)]) : el.points
      const points = path?.map(([px, py]): [number, number] => [Math.max(0, Math.min(1, px / (w * 1920))), Math.max(0, Math.min(1, py / (h * 1080)))])
      return { id: randomUUID(), kind, x, y, w, h, color: el.strokeColor, lineWidth: Math.max(1, Math.min(12, el.strokeWidth)), size: Math.max(12, Math.min(100, (el.fontSize ?? 44) * 1280 / 1920)), text: el.text ?? '', fontFamily: el.fontFamily, textEmphasis: el.textEmphasis, fitText: el.fitText, lineHeight: el.fitText ? el.lineHeight : undefined, image: el.fileId && pictures.has(`${si}:${Number(el.fileId.slice(5))}`) ? compiled.files[el.fileId]?.dataURL : undefined, pendingDescription: el.fileId && !pictures.has(`${si}:${Number(el.fileId.slice(5))}`) ? scene.beats[Number(el.fileId.slice(5))]?.sticker || undefined : undefined, points, strokeStyle: el.strokeStyle === 'dashed' ? 'dashed' as const : 'solid' as const, fillColor: /^#[0-9a-f]{6}$/i.test(el.backgroundColor) ? el.backgroundColor : undefined, fillStyle: el.fillStyle === 'hachure' ? 'hachure' as const : 'solid' as const, opacity: el.opacity / 100, rounded: !!el.roundness, textAlign: el.textAlign === 'center' ? 'center' as const : 'left' as const, cueGroup: group ? groups.get(group) : undefined, cueOffset: beatOffsets[compiled.beatOf[index]] + splitNarration(scene.beats[compiled.beatOf[index]].narration).slice(0, compiled.cueOf?.[index] ?? 0).join('').length, duration: kind === 'text' ? Math.max(.5, Math.min(12, (el.text?.length ?? 1) * .16)) : 1.5, drawOrder: ranks.get(index) ?? index, wait: .15 }
    })
    return { id: randomUUID(), name: scene.focus, items, background: { ...lightWoodBackground }, narration: scene.beats.map(beat => beat.narration).join(''), cueNarration: scene.beats.map(beat => beat.narration).join(''), holdSeconds: 0, ratio }
  })
  return { data: canvasProjectDataSchema.parse({ version: 1, name: plan.title, panels, assets, activePanel: 0, pen: 'pencil', subtitles: { ...defaultCanvasSubtitles, fontFamily: plan.subtitleFont ? whiteboardFonts[plan.subtitleFont] : defaultWhiteboardFont } }), warnings }
}

const generating = new Map<string, { cancelled: boolean }>()
const generatingRecords = new Set<string>()
const generationProgress = new Map<string, CanvasGenerationProgress>()
export function isCanvasGenerationActive(root: string, id: string): boolean { return generatingRecords.has(JSON.stringify([root, id])) }
export function activeCanvasGenerationIds(root: string): string[] {
  const result: string[] = []
  for (const key of generatingRecords) {
    const pair: unknown = JSON.parse(key)
    if (Array.isArray(pair) && pair[0] === root && typeof pair[1] === 'string') result.push(pair[1])
  }
  return result
}
export function getCanvasGenerationProgress(root: string, id: string): CanvasGenerationProgress | null { return generationProgress.get(JSON.stringify([root, id])) ?? null }
export function cancelCanvasGeneration(root: string): void { const job = generating.get(root); if (job) job.cancelled = true }

type GenerationDependencies = { storyboard: typeof generateStoryboard; image: typeof generateCanvasAsset; save: typeof saveCanvasProject; voice: typeof generateCanvasVoice; workflow?: typeof runStoryboardWorkflow; align?: typeof alignGeneratedCanvas; voiceStatuses?: typeof canvasVoiceStatuses; duplicate?: typeof duplicateCanvasProject; providedImages?: ReadonlyMap<string, CanvasAsset> }
const generationDependencies: GenerationDependencies = { storyboard: generateStoryboard, image: generateCanvasAsset, save: saveCanvasProject, voice: generateCanvasVoice, workflow: runStoryboardWorkflow, align: alignGeneratedCanvas, voiceStatuses: canvasVoiceStatuses }
async function resumeCanvasAssets(root: string, existing: CanvasProject, record: CanvasGenerationRecord, deps: GenerationDependencies, progress: (value: CanvasGenerationProgress) => void, cancelled: () => boolean): Promise<{ project: CanvasProject; warnings: string[] }> {
  let project = existing
  const warnings: string[] = []
  record.status = 'running'; record.error = null; await saveGenerationRecord(root, record)
  const pending = record.generateImages ? project.panels.flatMap(panel => panel.items.flatMap(item => item.pendingDescription && !item.image ? [{ panelId: panel.id, itemId: item.id, description: item.pendingDescription }] : [])) : []
  let completed = 0
  for (const task of pending) {
    if (cancelled()) break
    progress({ phase: 'images', completed, total: pending.length })
    let generated: Awaited<ReturnType<typeof deps.image>>
    try { generated = await deps.image(task.description) }
    catch { warnings.push(`图片生成失败，可在画布中重试：${task.description}`); completed++; continue }
    if (cancelled()) break
    const panels = project.panels.map(panel => {
      if (panel.id !== task.panelId) return panel
      const remaining = [...(panel.pendingStickers ?? [])], index = remaining.indexOf(task.description)
      if (index >= 0) remaining.splice(index, 1)
      return { ...panel, pendingStickers: remaining.length ? remaining : undefined, items: panel.items.map(item => item.id === task.itemId ? { ...item, image: generated.asset.image, pendingDescription: undefined } : item) }
    })
    project = await deps.save(root, project.id, project.revision, { ...project, panels, assets: [...project.assets, generated.asset], generationUsage: [...(project.generationUsage ?? []), { stage: 'image', model: generated.model, status: 'success', ...generated.usage }] })
    progress({ phase: 'images', completed: ++completed, total: pending.length })
  }
  const snapshot = { voice: project.voice, panels: project.panels.map(({ id, narration }) => ({ id, narration })) }
  const statuses = await (deps.voiceStatuses ?? canvasVoiceStatuses)(root, project.id, snapshot)
  const voicePanels = project.panels.filter(panel => panel.narration.trim() && statuses.some(status => status.panelId === panel.id && (status.state === 'missing' || status.state === 'stale')))
  for (let index = 0; index < voicePanels.length && !cancelled(); index++) {
    const panel = voicePanels[index]
    progress({ phase: 'voice', completed: index, total: voicePanels.length })
    try { await deps.voice(root, project.id, project.revision, panel.id, undefined, snapshot, true) }
    catch { warnings.push(`画布“${panel.name}”配音生成失败，可在旁白面板重试。`) }
    progress({ phase: 'voice', completed: index + 1, total: voicePanels.length })
  }
  if (statuses.some(status => status.state === 'unavailable')) warnings.push('配音配置不可用，请检查工程配音设置。')
  if (!cancelled() && deps.align && (record.stage !== 'complete' || record.warnings.some(warning => warning.includes('时机')))) {
    progress({ phase: 'alignment' })
    try {
      const aligned = await deps.align(root, project)
      if (!cancelled() && aligned.changed) {
        const current = await (deps.voiceStatuses ?? canvasVoiceStatuses)(root, project.id, snapshot)
        if (JSON.stringify(current) !== JSON.stringify(aligned.voiceSnapshot)) throw new Error('配音状态已改变')
        project = await deps.save(root, project.id, project.revision, aligned.data)
      }
      if (!cancelled()) warnings.push(...aligned.warnings)
    } catch { if (!cancelled()) warnings.push('画面时机检查未完成，已保留原有画布和配音，请在时间轴检查。') }
  }
  if (cancelled()) warnings.push('生成已停止，已保存的画布、素材和配音已保留。')
  record.projectId = project.id; record.status = cancelled() ? 'stopped' : 'complete'; record.stage = cancelled() ? record.stage : 'complete'; record.warnings = warnings
  await saveGenerationRecord(root, record)
  return { project, warnings }
}
export async function generateCanvasProject(root: string, topic: string, progress: (value: CanvasGenerationProgress) => void = () => {}, deps: GenerationDependencies = generationDependencies, voice?: CanvasProjectData['voice'], resumeId?: string, target?: { id: string; revision: string }, queueJobId?: string, options?: CanvasGenerationOptions) {
  const generationKey = queueJobId ? JSON.stringify([root, queueJobId]) : root
  let recordKey = resumeId ? JSON.stringify([root, resumeId]) : null
  if (generating.has(generationKey) || (recordKey && generatingRecords.has(recordKey))) throw new Error('白板视频：画布正在生成，请稍后重试。')
  const job = { cancelled: false }; generating.set(generationKey, job)
  if (recordKey) generatingRecords.add(recordKey)
  const notifyProgress = progress
  progress = value => { if (recordKey) generationProgress.set(recordKey, value); notifyProgress(value) }
  let record: CanvasGenerationRecord | undefined
  const attemptStarted = performance.now(); let imagesMs = 0, voiceMs = 0, timingSaved = false
  const finishTiming = () => {
    if (!record || timingSaved) return
    const previous = record.timings ?? { totalMs: 0, imagesMs: 0, voiceMs: 0 }
    record.timings = { totalMs: previous.totalMs + Math.round(performance.now() - attemptStarted), imagesMs: previous.imagesMs + imagesMs, voiceMs: previous.voiceMs + voiceMs }
    timingSaved = true
  }
  try {
    let generated: Awaited<ReturnType<typeof generateStoryboard>>
    if (deps.workflow) {
      if (!voice && !resumeId) throw new Error('白板视频：请选择配音方式。')
      record = resumeId ? await loadGenerationRecord(root, resumeId) : newGenerationRecord(topic, voice!)
      if (!resumeId) record.generateImages = options?.generateImages ?? true
      if (!recordKey) { recordKey = JSON.stringify([root, record.id]); generatingRecords.add(recordKey) }
      if (!resumeId && target) { const source = await loadCanvasProject(root, target.id); if (source.revision !== target.revision) throw new Error('白板视频：工程已修改，请重新打开后再生成。'); record.targetProjectId = source.id; record.targetRevision = source.revision; record.generationConfig = upgradeDefaultWhiteboardGenerationConfig(source.generationConfig); record.voice = source.voice }
      if (resumeId && record.status === 'running') { record.calls.forEach(call => { if (call.status === 'running') call.status = 'interrupted' }); record.status = 'interrupted' }
      if (record.targetProjectId && record.generatedPanelIds.length) { const existing = await loadCanvasProject(root, record.targetProjectId); if (record.generatedPanelIds.every(id => existing.panels.some(panel => panel.id === id))) return await resumeCanvasAssets(root, existing, record, deps, progress, () => job.cancelled) }
      if (record.projectId) {
        let project: CanvasProject | undefined
        try { project = await loadCanvasProject(root, record.projectId) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
        if (project) return await resumeCanvasAssets(root, project, record, deps, progress, () => job.cancelled)
      }
      record.status = 'running'; record.error = null; await saveGenerationRecord(root, record)
      generated = await deps.workflow(root, record, progress, () => job.cancelled)
    } else { progress({ phase: 'storyboard' }); generated = await deps.storyboard(root, topic) }
    const { plan } = generated
    const usage: NonNullable<CanvasProjectData['generationUsage']> = [{ stage: 'storyboard', model: generated.model, status: 'success', inputTokens: generated.inputTokens, outputTokens: generated.outputTokens, totalTokens: generated.totalTokens, images: null }]
    if (job.cancelled) throw new Error('白板视频：已取消生成。')
    const pictures = new Map<string, CanvasAsset>(deps.providedImages), warnings: string[] = [...(generated.warnings ?? [])]
    const pending = plan.scenes.map((scene, si) => scene.beats.flatMap((beat, bi) => beat.sticker && !pictures.has(`${si}:${bi}`) ? [beat.sticker] : []))
    let source: Awaited<ReturnType<typeof loadCanvasProject>> | undefined
    if (record?.targetProjectId) { source = await loadCanvasProject(root, record.targetProjectId); if (source.revision !== record.targetRevision) throw new Error('白板视频：工程已修改，未写入生成画布；请保存当前工程后重新生成。') }
    const ratio = source?.panels[source.activePanel].ratio ?? options?.ratio ?? 'landscape'
    let initial: ReturnType<typeof storyboardToCanvas>
    try { initial = storyboardToCanvas(plan, pictures, ratio) } catch { throw new Error('白板视频：分镜已生成，但无法转换为画布，请重试；本次模型调用可能已产生用量。') }
    initial.data.generationUsage = [...(source?.generationUsage ?? []), ...usage]
    const selectedVoice = record?.voice ?? voice; if (selectedVoice) initial.data.voice = selectedVoice
    initial.data.panels.forEach((panel, index) => { if (pending[index].length) panel.pendingStickers = [...pending[index]] })
    const offset = 0
    const labelCanvas = (message: string) => message.replace(/^画布 (\d+)/, (_, number: string) => `画布 ${Number(number) + offset}`)
    if (offset) { warnings.splice(0, warnings.length, ...warnings.map(labelCanvas)); initial.warnings = initial.warnings.map(labelCanvas) }
    if (record) { if (source) { if (!record.generatedPanelIds.length) record.generatedPanelIds = initial.data.panels.map(panel => panel.id); initial.data.panels.forEach((panel, index) => { panel.id = record!.generatedPanelIds[index] }) } else record.projectId ??= randomUUID(); record.stage = 'canvas'; await saveGenerationRecord(root, record) }
    const merge = (data: CanvasProjectData): CanvasProjectData => source ? { ...source, panels: data.panels.map(panel => ({ ...panel, ratio: source.panels[source.activePanel].ratio })), subtitles: { ...source.subtitles, ...(plan.subtitleFont ? { fontFamily: data.subtitles.fontFamily } : {}) }, assets: [...source.assets, ...data.assets], generationUsage: data.generationUsage, activePanel: 0 } : data
    if (source) {
      try { await (deps.duplicate ?? duplicateCanvasProject)(root, source.id) }
      catch { throw new Error('白板视频：生成前无法备份工程，原工程未替换。请检查工作区空间和权限后重试。') }
      if (job.cancelled) throw new Error('白板视频：已取消生成，原工程未替换。')
    }
    let project: Awaited<ReturnType<typeof deps.save>>
    try { project = source ? await deps.save(root, source.id, source.revision, merge(initial.data)) : await deps.save(root, null, null, initial.data, record?.projectId ?? undefined) } catch { throw new Error('白板视频：分镜已生成，但无法创建画布工程，请检查工作区空间和目录权限后重试。') }
    let layoutWarnings = initial.warnings
    const generateImages = record?.generateImages ?? options?.generateImages ?? true
    const total = generateImages ? pending.reduce((sum, items) => sum + items.length, 0) : 0; let completed = 0
    const voicePanels = project.panels.slice(offset).filter(panel => panel.narration.trim())
    const totalVoice = voicePanels.length; let done = 0
    const voiceSnapshot = { voice: project.voice, panels: project.panels.map(({ id, narration }) => ({ id, narration })) }
    const progressAssets = (phase: 'images' | 'voice') => progress({ phase, completed: phase === 'images' ? completed : done, total: phase === 'images' ? total : totalVoice, images: { completed, total }, voice: { completed: done, total: totalVoice } })
    const generateVoices = async () => {
      for (const panel of voicePanels) {
        if (job.cancelled) break
        progressAssets('voice')
        try { await deps.voice(root, project.id, project.revision, panel.id, undefined, voiceSnapshot, true) }
        catch { warnings.push(`画布“${panel.name}”配音生成失败，可在旁白面板重试。`) }
        done++; progressAssets('voice')
      }
    }
    const voiceStarted = performance.now()
    const voiceWork = generateVoices().finally(() => { voiceMs = totalVoice ? Math.round(performance.now() - voiceStarted) : 0 })
    const imageTasks = generateImages ? plan.scenes.flatMap((scene, si) => scene.beats.flatMap((beat, bi) => beat.sticker && !pictures.has(`${si}:${bi}`) ? [{ si, bi, beat }] : [])) : []
    type ImageResult = { status: 'success'; value: Awaited<ReturnType<typeof deps.image>> } | { status: 'failed'; reason: string } | { status: 'skipped' }
    const requests = new Map<number, Promise<ImageResult>>()
    let nextImage = 0, saveFailed = false
    const imageFailures = new Map<string, number>()
    const startImages = () => {
      while (!job.cancelled && nextImage < imageTasks.length && requests.size < 3) {
        const index = nextImage++, task = imageTasks[index]
        const request: Promise<ImageResult> = Promise.resolve().then(async () => {
          if (job.cancelled) return { status: 'skipped' as const }
          try { return { status: 'success' as const, value: await deps.image(task.beat.sticker) } } catch (error) { return { status: 'failed' as const, reason: error instanceof ImageProviderError ? error.message : error instanceof Error && error.message === '白板视频：请先在设置中配置图片模型。' ? error.message : '图片生成失败，请检查图片服务配置和应用日志。' } }
        })
        requests.set(index, request)
      }
    }
    const imagesStarted = performance.now()
    if (generateImages) progressAssets('images')
    startImages()
    for (let index = 0; index < imageTasks.length; index++) {
      const request = requests.get(index)
      if (!request) break
      const { si, bi, beat } = imageTasks[index]
      const result = await request; requests.delete(index)
      if (result.status === 'skipped') continue
      if (result.status === 'failed') { imageFailures.set(result.reason, (imageFailures.get(result.reason) ?? 0) + 1); usage.push({ stage: 'image', model: '', status: 'failed', inputTokens: null, outputTokens: null, totalTokens: null, images: null }); warnings.push(`画布 ${si + 1 + offset} 的图片生成失败，可在画布中重试：${beat.sticker}`); try { project = await deps.save(root, project.id, project.revision, { ...project, generationUsage: [...(source?.generationUsage ?? []), ...usage] }) } catch { warnings.push('用量记录无法保存，请检查工程。'); job.cancelled = true; saveFailed = true }; completed++; progressAssets('images'); if (saveFailed) break; startImages(); continue }
      const { asset } = result.value
      usage.push({ stage: 'image', model: result.value.model, status: 'success', ...result.value.usage })
      pictures.set(`${si}:${bi}`, asset)
      let converted: ReturnType<typeof storyboardToCanvas>
      try { converted = storyboardToCanvas(plan, pictures, ratio) } catch { warnings.push('图片转换失败，已保留之前保存的画布和素材。'); job.cancelled = true; saveFailed = true; break }
      converted.data.generationUsage = [...(source?.generationUsage ?? []), ...usage]
      converted.data.voice = project.voice
      const pos = pending[si].indexOf(beat.sticker); if (pos >= 0) pending[si].splice(pos, 1)
      converted.data.panels.forEach((panel, index) => { panel.id = project.panels[index + offset].id; if (pending[index].length) panel.pendingStickers = [...pending[index]] })
      try { project = await deps.save(root, project.id, project.revision, merge(converted.data)); layoutWarnings = converted.warnings.map(labelCanvas) }
      catch { warnings.push('部分图片无法保存，已保留之前保存的画布和图片；请打开工程检查剩余素材。'); job.cancelled = true; saveFailed = true }
      completed++; progressAssets('images')
      startImages()
      if (saveFailed) break
    }
    // Started requests must settle before returning, even after cancellation.
    await Promise.all(requests.values())
    for (const [reason, count] of imageFailures) warnings.push(`图片生成失败 ${count} 次：${reason}`)
    imagesMs = total ? Math.round(performance.now() - imagesStarted) : 0
    await voiceWork
    if (!job.cancelled && record && deps.align) {
      progress({ phase: 'alignment' }); record.stage = 'alignment'
      const entry: CanvasGenerationRecord['calls'][number] = { stage: 'alignment', status: 'running', model: generated.model, inputTokens: null, outputTokens: null, totalTokens: null, durationMs: null }
      record.calls.push(entry); await saveGenerationRecord(root, record)
      const started = performance.now()
      try {
        const aligned = await deps.align(root, project, usage => Object.assign(entry, usage))
        if (!job.cancelled) {
          if (aligned.changed) {
            const snapshot = { voice: project.voice, panels: project.panels.map(({ id, narration }) => ({ id, narration })) }
            const currentVoices = await (deps.voiceStatuses ?? canvasVoiceStatuses)(root, project.id, snapshot)
            if (JSON.stringify(currentVoices) !== JSON.stringify(aligned.voiceSnapshot)) throw new Error('配音状态已改变')
            project = await deps.save(root, project.id, project.revision, aligned.data)
          }
          warnings.push(...aligned.warnings)
        }
        if (!aligned.modelInvoked) record.calls.splice(record.calls.indexOf(entry), 1)
        entry.status = job.cancelled ? 'interrupted' : 'success'
      } catch {
        entry.status = 'failed'
        if (!job.cancelled) warnings.push('画面时机检查未完成，已保留原有画布和配音，请在时间轴检查。')
      }
      entry.durationMs = Math.round(performance.now() - started)
      await saveGenerationRecord(root, record)
    }
    if (job.cancelled) {
      warnings.push('生成已停止，已保存的画布、素材和配音已保留。')
      if (record) { finishTiming(); record.status = 'stopped'; record.warnings = [...new Set(warnings)]; await saveGenerationRecord(root, record) }
      return { project, warnings: [...warnings, ...layoutWarnings] }
    }
    if (record) { finishTiming(); record.projectId = project.id; record.status = job.cancelled ? 'stopped' : 'complete'; record.stage = 'complete'; record.warnings = [...new Set([...warnings, ...layoutWarnings])]; await saveGenerationRecord(root, record) }
    return { project, warnings: [...warnings, ...layoutWarnings] }
  } catch (error) { if (record) { finishTiming(); record.status = job.cancelled ? 'stopped' : 'failed'; record.error = error instanceof Error ? error.message.slice(0, 2000) : '生成失败，请重试。'; await saveGenerationRecord(root, record) }; throw error
  } finally { generating.delete(generationKey); if (recordKey) { generatingRecords.delete(recordKey); generationProgress.delete(recordKey) } }
}
