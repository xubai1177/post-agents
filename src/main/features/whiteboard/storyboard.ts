export class StoryboardValidationError extends Error {}
import type { Storyboard, StoryboardBeat, StoryboardScene, StoryboardElement, StoryboardRelation, ElementRef } from '../../../shared/whiteboard'
import { isWhiteboardFontId } from '../../../shared/whiteboard-fonts'
import { splitNarration } from '../../../shared/whiteboard-narration'
import { canvasImageLayoutTemplates, isCanvasImageLayout } from '../../../shared/canvas-image-layout'

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new StoryboardValidationError('分镜格式无效。')
  return value as Record<string, unknown>
}
function field(value: unknown, max: number, label: string, multiline = false): string {
  if (typeof value !== 'string' || !value.trim()) throw new StoryboardValidationError(`${label}为空。`)
  if (value.length > max) throw new StoryboardValidationError(`${label}超过 ${max} 字。`)
  const invalid = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/
  if (invalid.test(value)) throw new StoryboardValidationError(`${label}包含无效字符。`)
  return value.trim()
}
function validateBeat(input: unknown): StoryboardBeat {
  const beat = record(input)
  const narration = field(beat.narration, 2500, '旁白', true)
  const cueCount = splitNarration(narration).length
  const cue = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= cueCount) throw new StoryboardValidationError('画面出现时间对应的旁白片段无效，请重新选择。')
    return value
  }
  if (!Array.isArray(beat.elements) || beat.elements.length > 32) throw new StoryboardValidationError('每个节拍的绘制元素必须是数组，最多 32 个。')
  const elements = beat.elements.map((value): StoryboardElement => {
    const item = record(value)
    if (item.type !== 'text' && item.type !== 'arrow' && item.type !== 'box' && item.type !== 'circle') throw new StoryboardValidationError('不支持的绘制元素。')
    const element: StoryboardElement = { type: item.type, text: item.type !== 'text' && (item.text === undefined || item.text === null || (typeof item.text === 'string' && !item.text.trim())) ? '' : field(item.text, 120, '绘制元素') }
    if (item.font !== undefined) { if (!isWhiteboardFontId(item.font)) throw new StoryboardValidationError('绘制元素字体无效。'); element.font = item.font }
    if (item.cue !== undefined) element.cue = cue(item.cue)
    if (item.emphasis !== undefined) {
      if (item.type !== 'text' || (item.emphasis !== 'highlight' && item.emphasis !== 'circle' && item.emphasis !== 'underline')) throw new StoryboardValidationError('文字强调样式无效。')
      element.emphasis = item.emphasis
    }
    if (item.color !== undefined) {
      if (item.color !== 'ink' && item.color !== 'green' && item.color !== 'blue' && item.color !== 'red' && item.color !== 'orange') throw new StoryboardValidationError('绘制颜色无效。')
      element.color = item.color
    }
    const bounds = [item.x, item.y, item.width, item.height]
    if (bounds.some(value => value !== undefined)) {
      if (!bounds.every(value => typeof value === 'number' && Number.isFinite(value)) || typeof item.x !== 'number' || typeof item.y !== 'number' || typeof item.width !== 'number' || typeof item.height !== 'number' || item.x < 0 || item.y < 0 || item.width < 5 || item.height < 3 || item.x + item.width > 100 || item.y + item.height > 100) throw new StoryboardValidationError('绘制元素位置或尺寸无效。')
      Object.assign(element, { x: item.x, y: item.y, width: item.width, height: item.height })
    }
    return element
  })
  const sticker = beat.sticker === '' ? '' : field(beat.sticker, 300, '贴纸描述')
  const result: StoryboardBeat = { narration, sticker, elements }
  if (!sticker && (beat.stickerCue !== undefined || beat.stickerPosition !== undefined)) throw new StoryboardValidationError('未使用贴纸时不能设置贴纸位置或出现时间。')
  if (beat.stickerCue !== undefined) result.stickerCue = cue(beat.stickerCue)
  if (beat.stickerPosition !== undefined) {
    const p = record(beat.stickerPosition), { x, y, width, height } = p
    if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number' || ![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width < 5 || height < 5 || x + width > 100 || y + height > 100) throw new StoryboardValidationError('贴纸位置或尺寸无效。')
    result.stickerPosition = { x, y, width, height }
  }
  return result
}
export function validateStoryboard(input: unknown): Storyboard {
  const plan = record(input), title = field(plan.title, 80, '视频标题')
  if (!Array.isArray(plan.scenes) || plan.scenes.length < 1 || plan.scenes.length > 100) throw new StoryboardValidationError('分镜需要 1 至 100 个场景。')
  const scenes = plan.scenes.map((value, sceneIndex): StoryboardScene => {
    const scene = record(value), focus = field(scene.focus, 80, '画面重点')
    // Read older saved projects without altering their original data until a save is requested.
    if (scene.beats === undefined) {
      if (!Array.isArray(scene.elements) || scene.elements.length < 1 || scene.elements.length > 5) throw new StoryboardValidationError('旧分镜元素无效。')
      const elements = scene.elements.map((value): StoryboardElement => { const item = record(value); if (item.type !== 'text' && item.type !== 'arrow' && item.type !== 'box' && item.type !== 'circle') throw new StoryboardValidationError('不支持的绘制元素。'); return { type: item.type, text: field(item.text, 120, '绘制元素') } })
      return { focus, layout: 'list', beats: [{ narration: field(scene.narration, 180, '旁白', true), sticker: field(scene.sticker, 300, '贴纸描述'), elements }] }
    }
    if (!isCanvasImageLayout(scene.layout) && scene.layout !== 'story' && scene.layout !== 'list' && scene.layout !== 'columns' && scene.layout !== 'steps' && scene.layout !== 'diagram' && scene.layout !== 'concentric' && scene.layout !== 'spotlight') throw new StoryboardValidationError('不支持的场景布局。')
    if (!Array.isArray(scene.beats) || scene.beats.length < 1 || scene.beats.length > 4) throw new StoryboardValidationError('每个场景需要 1 至 4 个讲解节拍。')
    const beats = scene.beats.map((beat, beatIndex) => {
      try { return validateBeat(beat) } catch (error) { if (error instanceof StoryboardValidationError) throw new StoryboardValidationError(`画布 ${sceneIndex + 1}，讲解片段 ${beatIndex + 1}：${error.message}`); throw error }
    })
    const template = canvasImageLayoutTemplates.find(item => item.id === scene.layout)
    if (template && beats.filter(beat => beat.sticker).length !== template.count) throw new StoryboardValidationError('图片数量与布局模板不一致。')
    if (scene.layout === 'story' && !beats.some(beat => beat.sticker)) throw new StoryboardValidationError('故事画面需要至少一张图片。')
    if (scene.layout === 'spotlight' && (beats.length > 3 || beats.some(beat => beat.elements.length > 2))) throw new StoryboardValidationError('重点结论布局最多 3 个节拍，每个节拍最多 2 个元素。')
    if (scene.layout === 'concentric' && (beats.length < 2 || beats.length > 3 || beats.some(beat => beat.elements.length < 1 || beat.elements.length > 3))) throw new StoryboardValidationError('同心区域需要 2 至 3 个节拍，每个节拍需要 1 至 3 个元素。')
    if (scene.layout === 'diagram' && (beats.reduce((sum, beat) => sum + beat.elements.length, 0) < 1 || beats.reduce((sum, beat) => sum + beat.elements.length, 0) > 12)) throw new StoryboardValidationError('关系图需要 1 至 12 个画面元素，请调整或拆分场景。')
    const result: StoryboardScene = { focus, layout: scene.layout, beats }
    if (scene.titleFont !== undefined) { if (!isWhiteboardFontId(scene.titleFont)) throw new StoryboardValidationError('画布标题字体无效。'); result.titleFont = scene.titleFont }
    if (scene.relations !== undefined) {
      if (!Array.isArray(scene.relations) || scene.relations.length > 20) throw new StoryboardValidationError('场景关系不能超过 20 条。')
      const seen = new Set<string>()
      const ref = (input: unknown): ElementRef => {
        const point = record(input)
        if (typeof point.beat !== 'number' || !Number.isInteger(point.beat) || point.beat < 0 || point.beat >= beats.length || typeof point.element !== 'number' || !Number.isInteger(point.element) || point.element < 0 || point.element >= beats[point.beat].elements.length) throw new StoryboardValidationError('关系连线的元素不存在。')
        return { beat: point.beat, element: point.element }
      }
      result.relations = scene.relations.map((input): StoryboardRelation => {
        const value = record(input), from = ref(value.from), to = ref(value.to)
        if (from.beat === to.beat && from.element === to.element) throw new StoryboardValidationError('关系连线不能指向自身。')
        const a = beats[from.beat].elements[from.element], b = beats[to.beat].elements[to.element]
        if (a.x !== undefined && a.y !== undefined && a.width !== undefined && a.height !== undefined && b.x !== undefined && b.y !== undefined && b.width !== undefined && b.height !== undefined && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) throw new StoryboardValidationError('关系连线的节点重叠，请调整位置。')
        const key = `${from.beat}:${from.element}-${to.beat}:${to.element}`
        if (seen.has(key)) throw new StoryboardValidationError('关系连线重复。')
        seen.add(key)
        const relation: StoryboardRelation = { from, to }
        if (value.font !== undefined) { if (!isWhiteboardFontId(value.font)) throw new StoryboardValidationError('连线文字字体无效。'); relation.font = value.font }
        if (value.label !== undefined && value.label !== '') relation.label = field(value.label, 24, '连线文字')
        if (value.color !== undefined) {
          if (value.color !== 'ink' && value.color !== 'green' && value.color !== 'blue' && value.color !== 'red' && value.color !== 'orange') throw new StoryboardValidationError('连线颜色无效。')
          relation.color = value.color
        }
        if (value.style !== undefined) {
          if (value.style !== 'solid' && value.style !== 'dashed') throw new StoryboardValidationError('连线样式无效。')
          relation.style = value.style
        }
        return relation
      })
    }
    return result
  })
  if (plan.subtitleFont !== undefined && !isWhiteboardFontId(plan.subtitleFont)) throw new StoryboardValidationError('字幕字体无效。')
  return { title, scenes, ...(isWhiteboardFontId(plan.subtitleFont) ? { subtitleFont: plan.subtitleFont } : {}) }
}
export function parseStoryboardWithWarnings(raw: string, options?: { imageTemplates?: boolean }): { plan: Storyboard; warnings: string[] } {
  if (raw.length > 500000) throw new StoryboardValidationError('分镜数据过长。')
  let value: unknown
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) } catch { throw new StoryboardValidationError('模型未返回有效的分镜数据。') }
  const root = record(value), warnings: string[] = []
  if (root.subtitleFont !== undefined && !isWhiteboardFontId(root.subtitleFont)) { delete root.subtitleFont; warnings.push('字幕字体无法识别，已使用默认字体。') }
  if (!Array.isArray(root.scenes)) return { plan: validateStoryboard(root), warnings }
  const scenes: Record<string, unknown>[] = []
  for (const input of root.scenes) {
    const scene = record(input)
    if (scene.titleFont !== undefined && !isWhiteboardFontId(scene.titleFont)) { delete scene.titleFont; warnings.push('部分画布标题字体无法识别，已使用默认字体。') }
    if (!Array.isArray(scene.beats)) { scenes.push(scene); continue }
    const originalBeats = scene.beats
    const isImageTemplate = isCanvasImageLayout(scene.layout) || (options?.imageTemplates === true && scene.layout === 'story')
    const chunkSize = 4
    for (let start = 0; start < originalBeats.length; start += chunkSize) {
      const beats = originalBeats.slice(start, start + chunkSize).map(record)
      const elementMaps: Map<number, number>[] = []
      const current: Record<string, unknown> = { ...scene, beats }
      const label = `画布 ${scenes.length + 1}`
      if (originalBeats.length > chunkSize) warnings.push(`${label}：原场景节拍较多，已拆分画布，请检查衔接。`)
      if (isImageTemplate) {
        const count = beats.filter(beat => typeof beat.sticker === 'string' && beat.sticker.trim()).length
        const chosen = canvasImageLayoutTemplates.find(template => template.id === current.layout && template.count === count)
        const actual = chosen?.id ?? (count === 1 ? 'image-single' : count === 2 ? 'image-pair' : count === 3 ? 'image-triad' : count === 4 ? 'image-grid' : 'list')
        if (current.layout !== actual) { current.layout = actual; warnings.push(`${label}：已按图片数量调整布局模板，请检查画面。`) }
      }
      let needsList = !isCanvasImageLayout(current.layout) && !['story', 'list', 'columns', 'steps', 'diagram', 'concentric', 'spotlight'].includes(String(current.layout))
      if (current.layout === 'spotlight' && (beats.length > 3 || beats.some(b => Array.isArray(b.elements) && b.elements.length > 2))) needsList = true
      if (current.layout === 'concentric' && (beats.length < 2 || beats.length > 3 || beats.some(b => !Array.isArray(b.elements) || b.elements.length < 1 || b.elements.length > 3))) needsList = true
      if (current.layout === 'diagram' && (beats.reduce((sum, b) => sum + (Array.isArray(b.elements) ? b.elements.length : 0), 0) < 1 || beats.reduce((sum, b) => sum + (Array.isArray(b.elements) ? b.elements.length : 0), 0) > 12)) needsList = true
      if (current.layout === 'story' && !beats.some(b => typeof b.sticker === 'string' && b.sticker.trim())) needsList = true
      if (needsList) { current.layout = 'list'; warnings.push(`${label}：原布局不适合当前内容，已改为图文列表，请检查排版。`) }
      for (const [bi, beat] of beats.entries()) {
        const location = `${label}，讲解片段 ${bi + 1}`
        const indexMap = new Map<number, number>()
        if (Array.isArray(beat.elements)) {
          const retained: unknown[] = []
          for (const [index, rawElement] of beat.elements.entries()) {
            const element = record(rawElement)
            if (element.type === 'text' && (element.text === undefined || element.text === null || (typeof element.text === 'string' && !element.text.trim()))) {
              warnings.push(`${location}：空文字元素已移除，请检查画面。`); continue
            }
            if (typeof element.text === 'string' && /[\u0000-\u001f\u007f]/.test(element.text)) {
              element.text = element.text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
              warnings.push(`${location}：绘制文字中的控制字符已替换为空格，请检查文字。`)
              if (element.type === 'text' && !element.text) { warnings.push(`${location}：空文字元素已移除，请检查画面。`); continue }
            }
            indexMap.set(index, retained.length); retained.push(element)
          }
          beat.elements = retained
        }
        elementMaps.push(indexMap)
        if (beat.sticker === undefined || beat.sticker === null) { beat.sticker = ''; warnings.push(`${location}：未提供图片描述，请检查是否需要添加图片。`) }
        if (beat.elements === undefined || beat.elements === null) { beat.elements = []; warnings.push(`${location}：未提供绘制元素，已保留旁白和图片。`) }
        const cueCount = typeof beat.narration === 'string' ? splitNarration(beat.narration.trim()).length : 0
        const cue = (item: Record<string, unknown>, key: string) => {
          if (item[key] === undefined) return
          const n = item[key]
          if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n >= cueCount) {
            delete item[key]; warnings.push(`${location}：画面出现时间无法对应旁白，已使用默认时机，请检查同步。`)
          }
        }
        const resolveCueText = (item: Record<string, unknown>, textKey: string, cueKey: string) => {
          if (item[textKey] === undefined) return
          const quote = item[textKey], narration = typeof beat.narration === 'string' ? beat.narration.trim() : ''
          delete item[textKey]
          const start = typeof quote === 'string' && quote.trim() ? narration.indexOf(quote) : -1
          if (start < 0 || typeof quote !== 'string' || narration.lastIndexOf(quote) !== start) {
            delete item[cueKey]; warnings.push(`${location}：旁白原文无法唯一定位，已使用默认时机，请检查同步。`); return
          }
          let offset = 0
          const parts = splitNarration(narration)
          const index = parts.findIndex(part => { const next = offset + part.length; const found = start < next; offset = next; return found })
          if (index >= 0) item[cueKey] = index
        }
        if (!beat.sticker && (beat.stickerCue !== undefined || beat.stickerCueText !== undefined)) { delete beat.stickerCue; delete beat.stickerCueText; warnings.push(`${location}：没有图片，已移除图片出现时间。`) }
        else { resolveCueText(beat, 'stickerCueText', 'stickerCue'); cue(beat, 'stickerCue') }
        const position = (item: Record<string, unknown>, keys: string[], minWidth: number, minHeight: number) => {
          if (!keys.some(key => item[key] !== undefined)) return
          const [x, y, w, h] = keys.map(key => item[key])
          if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number' || ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w < minWidth || h < minHeight || x + w > 100 || y + h > 100) {
            keys.forEach(key => delete item[key]); warnings.push(`${location}：位置或尺寸无效，已改为自动布局。`)
          }
        }
        if (!beat.sticker && beat.stickerPosition !== undefined) { delete beat.stickerPosition; warnings.push(`${location}：没有图片，已移除图片位置。`) }
        else if (beat.stickerPosition && typeof beat.stickerPosition === 'object' && !Array.isArray(beat.stickerPosition)) {
          const p = beat.stickerPosition as Record<string, unknown>; position(p, ['x', 'y', 'width', 'height'], 5, 5)
          if (!['x', 'y', 'width', 'height'].every(key => key in p)) { delete beat.stickerPosition; warnings.push(`${location}：图片位置不完整，已改为自动布局。`) }
        } else if (beat.stickerPosition !== undefined) { delete beat.stickerPosition; warnings.push(`${location}：图片位置无效，已改为自动布局。`) }
        if (Array.isArray(beat.elements)) for (const rawElement of beat.elements) {
          const element = record(rawElement); if (element.font !== undefined && !isWhiteboardFontId(element.font)) { delete element.font; warnings.push(`${location}：文字字体无法识别，已使用默认字体。`) }; resolveCueText(element, 'cueText', 'cue'); cue(element, 'cue')
          if (element.color !== undefined && !['ink', 'green', 'blue', 'red', 'orange'].includes(String(element.color))) { delete element.color; warnings.push(`${location}：颜色无法识别，已使用默认颜色。`) }
          if (element.emphasis !== undefined && (element.type !== 'text' || !['highlight', 'circle', 'underline'].includes(String(element.emphasis)))) { delete element.emphasis; warnings.push(`${location}：文字强调样式无法识别，已使用默认样式。`) }
          position(element, ['x', 'y', 'width', 'height'], 5, 3)
        }
      }
      // Removing empty labels can change whether a constrained layout remains valid.
      if ((current.layout === 'diagram' && !beats.some(beat => Array.isArray(beat.elements) && beat.elements.length)) || (current.layout === 'concentric' && beats.some(beat => !Array.isArray(beat.elements) || !beat.elements.length))) {
        current.layout = 'list'; warnings.push(`${label}：移除空文字后原布局不再适用，已改为图文列表，请检查排版。`)
      }
      // Keep only relations whose endpoints survive a split and pass the normal validator.
      if (Array.isArray(scene.relations)) {
        const kept: unknown[] = []
        for (const rawRelation of scene.relations) {
          try {
            const relation = record(rawRelation), from = record(relation.from), to = record(relation.to)
            if (relation.font !== undefined && !isWhiteboardFontId(relation.font)) { delete relation.font; warnings.push(`${label}：连线文字字体无法识别，已使用默认字体。`) }
            if (typeof from.beat !== 'number' || !Number.isInteger(from.beat) || from.beat < 0 || from.beat >= originalBeats.length || typeof to.beat !== 'number' || !Number.isInteger(to.beat) || to.beat < 0 || to.beat >= originalBeats.length) throw new StoryboardValidationError('关系连线的元素不存在。')
            if (typeof from.beat !== 'number' || typeof to.beat !== 'number' || from.beat < start || from.beat >= start + beats.length || to.beat < start || to.beat >= start + beats.length) continue
            const fromBeat = from.beat - start, toBeat = to.beat - start
            const fromElement = typeof from.element === 'number' ? elementMaps[fromBeat].get(from.element) : undefined
            const toElement = typeof to.element === 'number' ? elementMaps[toBeat].get(to.element) : undefined
            if (fromElement === undefined || toElement === undefined) throw new StoryboardValidationError('关系连线的元素不存在。')
            const candidate = { ...relation, from: { ...from, beat: fromBeat, element: fromElement }, to: { ...to, beat: toBeat, element: toElement } }
            validateStoryboard({ title: '检查', scenes: [{ ...current, relations: [...kept, candidate] }] })
            kept.push(candidate)
          } catch { warnings.push(`${label}：部分关系连线无效，未生成该连线，请检查。`) }
        }
        current.relations = kept
        if (originalBeats.length > 4 && start === 0 && scene.relations.some(rawRelation => {
          try { const r = record(rawRelation), a = record(r.from), b = record(r.to); return typeof a.beat === 'number' && typeof b.beat === 'number' && Math.floor(a.beat / 4) !== Math.floor(b.beat / 4) } catch { return false }
        })) warnings.push(`${label}：跨画布连线无法保留，请检查场景关系。`)
      }
      scenes.push(current)
    }
    if (!originalBeats.length) { scene.beats = []; scenes.push(scene) }
  }
  root.scenes = scenes
  return { plan: validateStoryboard(root), warnings: [...new Set(warnings)] }
}
export function parseStoryboard(raw: string): Storyboard { return parseStoryboardWithWarnings(raw).plan }
