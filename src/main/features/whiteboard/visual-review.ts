import type { Storyboard } from '../../../shared/whiteboard'
import { compileScene, describeLayoutIssues } from './scene-compiler'

/** Estimated geometry for model review. The image aspect ratio is unknown before generation. */
export function storyboardVisualPreview(plan: Storyboard, ratio: 'landscape' | 'vertical') {
  const percent = (value: number, total: number) => Math.round(value / total * 1000) / 10
  return plan.scenes.map(scene => {
    const compiled = compileScene({ ...scene, beats: scene.beats.map(beat => ({
      ...beat, start: 0, duration: 1,
      image: beat.sticker ? { dataURL: '', width: 3, height: 2 } : undefined
    })) }, ratio)
    return {
      focus: scene.focus,
      layout: scene.layout,
      items: compiled.elements.map((item, index) => ({
        beat: compiled.beatOf[index], type: item.type, ...(item.text ? { text: item.text } : {}),
        x: percent(item.x, 1920), y: percent(item.y, 1080),
        width: percent(item.width, 1920), height: percent(item.height, 1080)
      })),
      collisions: describeLayoutIssues(compiled.layoutIssues)
    }
  })
}
