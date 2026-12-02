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
  const parallel = progress?.images && progress.voice
  const percent = canvasOverallProgress(progress)
  const label = parallel ? '图片与配音处理' : stages.find(item => item.id === progress?.phase)?.action ?? '正在准备生成'
  return <span className="wb-project-progress">
    <span className="wb-project-progress-label"><span>{label} · 整体进度（按阶段）</span><span>{percent}%</span></span>
    <span className="wb-generation-progress-track wb-project-progress-track" role="progressbar" aria-label="工程生成整体进度（按阶段）" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${label}，整体进度 ${percent}%`}><span className="is-determinate" style={{ width: `${percent}%` }}/></span>
  </span>
}

export function CanvasGenerationProgress({ progress, cancelling }: { progress: GenerationProgress | null; cancelling: boolean }) {
  const stage = stages.find(item => item.id === progress?.phase)
  const total = progress?.total, completed = progress?.completed
  const known = typeof total === 'number' && Number.isFinite(total) && total > 0 && typeof completed === 'number' && Number.isFinite(completed)
  const current = known ? Math.max(0, Math.min(total, completed)) : 0
  const parallel = !!progress?.images && !!progress.voice
  const label = cancelling ? '正在停止生成' : parallel ? '正在生成图片和配音' : stage?.action ?? '正在准备生成'
  return <section className="wb-generation-progress" aria-label="画布生成进度">
    {!cancelling && <CanvasProjectProgress progress={progress}/>}
    <div className="wb-generation-progress-heading"><div><span className="wb-generation-progress-kicker">生成进度</span><strong role="status" aria-live="polite">{label}…</strong></div>{known && !parallel && !cancelling && <span className="wb-generation-progress-count">已处理 {current} / {total}</span>}</div>
    {parallel && !cancelling ? <div className="wb-generation-progress-parallel">{([['图片', progress!.images!], ['配音', progress!.voice!]] as const).map(([name, value]) => {
      const total = Math.max(0, value.total), current = Math.max(0, Math.min(total, value.completed))
      return <div key={name} className="wb-generation-progress-row"><div><span>{name}</span><span>{total ? `已处理 ${current} / ${total}` : '无需生成'}</span></div><div className="wb-generation-progress-track" role="progressbar" aria-label={`${name}进度`} aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={total ? current : 1}><span className="is-determinate" style={{ width: `${total ? current / total * 100 : 100}%` }}/></div></div>
    })}</div> : <div className="wb-generation-progress-track" role="progressbar" aria-label={known && !cancelling ? `${stage?.label ?? '当前阶段'}进度` : label} {...(known && !cancelling ? { 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': current } : {})}><span className={known && !cancelling ? 'is-determinate' : 'is-indeterminate'} style={known && !cancelling ? { width: `${current / total * 100}%` } : undefined}/></div>}
    <div className="wb-generation-progress-stages" aria-label="生成阶段">{stages.map(item => <span key={item.id} className={!cancelling && (parallel ? item.id === 'images' || item.id === 'voice' : item.id === progress?.phase) ? 'is-current' : undefined} aria-current={!parallel && item.id === progress?.phase && !cancelling ? 'step' : undefined}>{item.label}</span>)}</div>
    {cancelling && <p>当前步骤完成后停止，已生成的结果会保留。</p>}
  </section>
}
