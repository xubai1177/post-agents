import type { Storyboard } from '../../../shared/whiteboard'
import { compileScene, describeLayoutIssues } from './scene-compiler'

/** Detect missing visual content without prescribing a particular medium. */
export function storyboardVisualIssues(plan: Storyboard): string[] {
  return plan.scenes.flatMap((scene, index) => {
    const hasVisual = scene.beats.some(beat => beat.sticker.trim() || beat.elements.length > 0)
    if (!hasVisual) return [`画布 ${index + 1} 没有画面元素，可能出现空画面。`]
    const first = scene.beats[0]
    const startsWithVisual = (first.sticker.trim() && (first.stickerCue === undefined || first.stickerCue === 0)) || first.elements.some(element => element.cue === undefined || element.cue === 0)
    return startsWithVisual ? [] : [`画布 ${index + 1} 开头没有画面元素，可能出现空画面。`]
  })
}

/** Estimated geometry for model review. The image aspect ratio is unknown before generation. */
export function storyboardVisualPreview(plan: Storyboard, ratio: 'landscape' | 'vertical') {
  const percent = (value: number, total: number) => Math.round(value / total * 1000) / 10
  return plan.scenes.map(scene => {
    const compiled = compileScene({ ...scene, beats: scene.beats.map(beat => ({
      ...beat, start: 0, duration: 1,
      image: beat.sticker ? { dataURL: '', width: 3, height: 2 } : undefined
    })) }, ratio, { showTitle: false, canvasTypography: true })
    return {
      focus: scene.focus,
      layout: scene.layout,
      items: compiled.elements.map((item, index) => ({
        beat: compiled.beatOf[index], type: item.type, ...(item.text ? { text: item.text, fontSize: item.fontSize, emphasis: item.textEmphasis } : {}),
        x: percent(item.x, 1920), y: percent(item.y, 1080),
        width: percent(item.width, 1920), height: percent(item.height, 1080)
      })),
      collisions: describeLayoutIssues(compiled.layoutIssues)
    }
  })
}
