import { useMemo } from 'react'
import { AlertCircle, ImageOff } from 'lucide-react'
import { groupCanvasGenerationWarnings } from './canvas-generation-warnings'
import { Button } from '../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'

export function CanvasGenerationResult({ open, onOpenChange, warnings, review }: { open: boolean; onOpenChange: (open: boolean) => void; warnings: string[]; review: string | null }) {
  const { images, other } = useMemo(() => groupCanvasGenerationWarnings(warnings, Boolean(review)), [warnings, review])
  const imageCount = images.reduce((sum, [, descriptions]) => sum + descriptions.length, 0)
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="wb-result-dialog sm:max-w-xl">
    <DialogHeader className="wb-result-header"><DialogTitle>生成结果</DialogTitle><DialogDescription>以下为生成时的记录，重试后的状态请以画布为准。</DialogDescription></DialogHeader>
    <div className="wb-result-body">
      {imageCount > 0 && <section className="wb-result-section" aria-labelledby="wb-result-images"><div className="wb-result-section-heading"><ImageOff aria-hidden="true"/><div><h3 id="wb-result-images">图片生成失败</h3><p>{imageCount} 张图片 · 涉及 {images.length} 张画布</p></div></div><p className="wb-result-hint">进入对应画布，选中图片占位元素后可重新生成。</p><div className="wb-result-groups">{images.map(([number, descriptions]) => <details key={number}><summary><span>画布 {number}</span><span>{descriptions.length} 张图片</span></summary><ol>{descriptions.map((description, index) => <li key={`${index}-${description}`}>{description}</li>)}</ol></details>)}</div></section>}
      {other.length > 0 && <section className="wb-result-section" aria-labelledby="wb-result-other"><div className="wb-result-section-heading"><AlertCircle aria-hidden="true"/><div><h3 id="wb-result-other">其他待检查事项</h3><p>{other.length} 项</p></div></div><ul className="wb-result-warnings">{other.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul></section>}
      {review && <details className="wb-result-review"><summary>内容与画面检查</summary><p>{review}</p></details>}
      {!imageCount && !other.length && !review && <p className="wb-result-hint">没有需要处理的事项。</p>}
    </div><DialogFooter className="wb-result-footer"><Button onClick={() => onOpenChange(false)}>完成</Button></DialogFooter>
  </DialogContent></Dialog>
}
