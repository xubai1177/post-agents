import type { CanvasGenerationProgress } from '../../../shared/whiteboard'

/** Six equally weighted workflow stages; the asset stage is refined by completed work. */
export function canvasOverallProgress(progress: CanvasGenerationProgress | null): number {
  if (!progress) return 0
  const step = { analysis: 0, narration: 1, storyboard: 2, review: 3, images: 4, voice: 4, alignment: 5 }[progress.phase]
  let fraction = 0
  if ((progress.phase === 'images' || progress.phase === 'voice') && progress.images && progress.voice) {
    const values = [progress.images, progress.voice]
    if (values.every(item => Number.isFinite(item.total) && item.total >= 0 && Number.isFinite(item.completed) && item.completed >= 0)) {
      const total = values.reduce((sum, item) => sum + item.total, 0)
      const completed = values.reduce((sum, item) => sum + Math.min(item.completed, item.total), 0)
      fraction = total > 0 ? completed / total : 1
    }
  }
  return Math.min(99, Math.floor((step + fraction) / 6 * 100))
}
