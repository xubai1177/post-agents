import type { SceneLayout } from './whiteboard'

export type CanvasImageLayout = Extract<SceneLayout, 'image-single' | 'image-pair' | 'image-feature' | 'image-triad' | 'image-strip' | 'image-grid'>
export interface CanvasImageLayoutBox { x: number; y: number; w: number; h: number }
export const canvasImageLayoutTemplates: { id: CanvasImageLayout; label: string; description: string; count: number }[] = [
  { id: 'image-single', label: '单图', description: '突出一个画面', count: 1 },
  { id: 'image-pair', label: '双图对照', description: '并列比较两个画面', count: 2 },
  { id: 'image-feature', label: '主次双图', description: '主体搭配补充画面', count: 2 },
  { id: 'image-triad', label: '三图品字', description: '展示三个关联画面', count: 3 },
  { id: 'image-strip', label: '三图序列', description: '呈现连续变化', count: 3 },
  { id: 'image-grid', label: '四图网格', description: '并列展示四个画面', count: 4 }
]
export function isCanvasImageLayout(value: unknown): value is CanvasImageLayout {
  return canvasImageLayoutTemplates.some(template => template.id === value)
}
/** Coordinates use the same normalized canvas space as the scene compiler. */
export function canvasImageLayoutCell(layout: CanvasImageLayout, index: number, vertical: boolean): CanvasImageLayoutBox {
  if (layout === 'image-single') return { x: 150, y: 205, w: 1620, h: 680 }
  if (layout === 'image-pair') return vertical ? { x: 180, y: 200 + index * 350, w: 1560, h: 330 } : { x: 125 + index * 850, y: 215, w: 820, h: 660 }
  if (layout === 'image-feature') return vertical ? (index === 0 ? { x: 180, y: 200, w: 1560, h: 420 } : { x: 430, y: 650, w: 1060, h: 230 }) : (index === 0 ? { x: 120, y: 210, w: 1080, h: 670 } : { x: 1270, y: 340, w: 500, h: 390 })
  if (layout === 'image-strip') return vertical ? { x: 180, y: 200 + index * 230, w: 1560, h: 210 } : { x: 100 + index * 575, y: 230, w: 540, h: 620 }
  if (layout === 'image-grid') return { x: 140 + (index % 2) * 840, y: 200 + Math.floor(index / 2) * 350, w: 800, h: 325 }
  if (vertical) return index === 0 ? { x: 180, y: 200, w: 1560, h: 320 } : { x: 180 + (index - 1) * 790, y: 545, w: 770, h: 330 }
  return index === 0 ? { x: 560, y: 195, w: 800, h: 330 } : { x: 140 + (index - 1) * 840, y: 550, w: 800, h: 330 }
}
