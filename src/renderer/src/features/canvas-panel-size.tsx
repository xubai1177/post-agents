import { useEffect, useRef, useState } from 'react'

export function useCanvasPanelSize(key: string, fallback: number, min: number, max: number): [number, (value: number) => void] {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(`whiteboard.panel.${key}`)
      const parsed = saved === null ? fallback : Number(saved)
      return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback
    } catch { return fallback }
  })
  useEffect(() => { try { localStorage.setItem(`whiteboard.panel.${key}`, String(value)) } catch { /* The current session can still use the selected size. */ } }, [key, value])
  return [value, setValue]
}

type SplitterProps = { label: string; value: number; min: number; max: number; orientation: 'horizontal' | 'vertical'; direction?: 1 | -1; onChange: (value: number) => void; percent?: boolean }
export function CanvasPanelSplitter({ label, value, min, max, orientation, direction = 1, onChange, percent = false }: SplitterProps) {
  const drag = useRef<{ coordinate: number; value: number; extent: number } | null>(null)
  const vertical = orientation === 'vertical'
  return <div className={`wb-panel-splitter ${vertical ? 'vertical' : 'horizontal'}`} role="separator" tabIndex={0} aria-label={label} aria-orientation={orientation} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)} onPointerDown={event => { const parent = event.currentTarget.parentElement; if (!parent || event.button !== 0) return; const rect = parent.getBoundingClientRect(); drag.current = { coordinate: vertical ? event.clientX : event.clientY, value, extent: vertical ? rect.width : rect.height }; event.currentTarget.setPointerCapture(event.pointerId) }} onPointerMove={event => { if (!drag.current) return; const delta = (vertical ? event.clientX : event.clientY) - drag.current.coordinate; const amount = percent ? delta * 100 / Math.max(1, drag.current.extent) : delta; onChange(Math.max(min, Math.min(max, drag.current.value + direction * amount))) }} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} onKeyDown={event => { const negative = vertical ? 'ArrowLeft' : 'ArrowUp', positive = vertical ? 'ArrowRight' : 'ArrowDown'; if (event.key !== negative && event.key !== positive) return; event.preventDefault(); onChange(Math.max(min, Math.min(max, value + direction * (event.key === positive ? 1 : -1) * (percent ? 5 : 16)))) }}/>
}
