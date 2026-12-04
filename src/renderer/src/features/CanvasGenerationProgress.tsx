import runningGirl from '../assets/canvas-running-sprites-v1.png'
import type { CanvasGenerationProgress as GenerationProgress } from '../../../shared/whiteboard'
import { canvasOverallProgress } from './canvas-overall-progress'

const stages: { id: GenerationProgress['phase']; label: string; action: string }[] = [
  { id: 'analysis', label: '内容策划', action: '正在分析内容' },
  { id: 'narration', label: '讲解稿', action: '正在撰写讲解稿' },
  { id: 'storyboard', label: '分镜', action: '正在设计分镜' },
  { id: 'review', label: '内容检查', action: '正在检查内容和画面' },
  { id: 'images', label: '图片', action: '正在生成图片' },
  { id: 'voice', label: '配音', action: '正在生成配音' },
  { id: 'alignment', label: '画面时机', action: '正在检查画面时机' }
]

export function CanvasProjectProgress({ progress }: { progress: GenerationProgress | null }) {
  const parallel = progress?.images && progress.images.total > 0 && progress.voice
  const percent = canvasOverallProgress(progress)
  const label = parallel ? '图片与配音处理' : stages.find(item => item.id === progress?.phase)?.action ?? '正在准备生成'
  return <span className="wb-project-progress">
    <span className="wb-project-progress-label"><span>{label}…</span><span>{percent}%</span></span>
    <span className="wb-generation-progress-track wb-project-progress-track" role="progressbar" aria-label="工程生成整体进度（按阶段）" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${label}，整体进度 ${percent}%`}><span className="is-determinate" style={{ width: `${percent}%` }}/></span>
  </span>
}

export function CanvasGenerationProgress({ progress, cancelling }: { progress: GenerationProgress | null; cancelling: boolean }) {
  return <div className="wb-generation-loading-content" role="status" aria-live="polite">
    <span className="wb-running-person" aria-hidden="true" style={{ backgroundImage: `url(${runningGirl})` }}/>
    <strong>{cancelling ? '正在取消…' : '正在生成画布…'}</strong>
    {cancelling ? <p>当前步骤结束后取消，已生成的结果会保留。</p> : <CanvasProjectProgress progress={progress}/>}
  </div>
}
