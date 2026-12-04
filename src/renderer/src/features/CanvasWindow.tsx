import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../components/ui/alert-dialog'
import { useMessage } from '../components/MessageProvider'
import { resolveAppearance } from './appearance'
import { themePresetForColor } from '../../../shared/settings'
import { WhiteboardCanvas } from './WhiteboardCanvas'

/** Standalone renderer: use the same saved appearance as the main workbench. */
export function CanvasWindow() {
  const [confirmClose, setConfirmClose] = useState(false)
  const showMessage = useMessage()
  useEffect(() => window.canvasApi.onCloseBlocked(() => setConfirmClose(true)), [])
  useEffect(() => {
    let active = true
    document.documentElement.dataset.windowSurface = 'canvas'
    const system = window.matchMedia('(prefers-color-scheme: dark)')
    const refresh = async () => {
      const result = await window.canvasApi.appearance()
      if (!active || !result.ok) return
      const root = document.documentElement
      root.dataset.theme = resolveAppearance(result.value.appearance, system.matches)
      root.dataset.palette = themePresetForColor(result.value.accentColor)?.id ?? 'custom'
      root.style.setProperty('--brand', result.value.accentColor)
      root.style.setProperty('--panel-opacity', `${result.value.panelOpacity}%`)
    }
    const update = () => { void refresh().catch(() => {}) }
    update(); system.addEventListener('change', update); window.addEventListener('focus', update)
    return () => { active = false; delete document.documentElement.dataset.windowSurface; system.removeEventListener('change', update); window.removeEventListener('focus', update) }
  }, [])
  return <><WhiteboardCanvas onBack={async () => { const result = await window.canvasApi.close(); if (!result.ok) throw new Error(result.error) }} onBusy={() => {}}/>
    <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}><AlertDialogContent className="wb-close-confirm"><AlertDialogHeader className="wb-close-confirm-header"><span className="wb-close-confirm-icon"><AlertTriangle aria-hidden="true" size={20}/></span><div><AlertDialogTitle>关闭画布？</AlertDialogTitle><AlertDialogDescription>未保存的工程更改将在关闭后丢失，正在进行的生成或导出也会中断。</AlertDialogDescription></div></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>继续编辑</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => { void window.canvasApi.confirmClose().then(result => { if (!result.ok) showMessage(result.error, true) }).catch(() => showMessage('无法关闭画布，请重试。', true)) }}>关闭画布</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>
}
