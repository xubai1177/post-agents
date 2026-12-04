import { ContextMenu } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal, Copy, Download, Shapes, Trash2 } from 'lucide-react'
import { Button } from '../components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/dropdown-menu'

export function CanvasProjectThumbnail({ id, updatedAt }: { id: string; updatedAt: string }) {
  const ref = useRef<HTMLSpanElement>(null), [visible, setVisible] = useState(false), [src, setSrc] = useState<string | null>(null)
  useEffect(() => { const node = ref.current; if (!node) return; const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect() } }, { rootMargin: '160px' }); observer.observe(node); return () => observer.disconnect() }, [])
  useEffect(() => { if (!visible) return; let active = true; setSrc(null); void window.canvasApi.projectThumbnail(id).then(result => { if (active && result.ok) setSrc(result.value) }).catch(() => {}); return () => { active = false } }, [id, updatedAt, visible])
  return <span ref={ref} className="wb-library-cover">{src ? <img src={src} alt="" width={240} height={135}/> : <Shapes aria-hidden="true"/>}</span>
}

export function CanvasProjectCard({ name, disabled, onCopy, onExport, onDelete, children }: { name: string; disabled: boolean; onCopy: () => void; onExport: () => void; onDelete: () => void; children: React.ReactNode }) {
  return <ContextMenu.Root>
    <ContextMenu.Trigger asChild><div className="wb-project-card-wrap">{children}<DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className="wb-project-menu-button" aria-label={`${name}的操作`} disabled={disabled}><MoreHorizontal aria-hidden="true"/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={onCopy}><Copy aria-hidden="true"/>复制工程</DropdownMenuItem><DropdownMenuItem onSelect={onExport}><Download aria-hidden="true"/>导出工程</DropdownMenuItem><DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true"/>删除工程</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div></ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Content className="z-50 min-w-32 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"><ContextMenu.Item disabled={disabled} onSelect={onCopy} className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden focus:bg-accent data-[disabled]:opacity-50"><Copy className="size-4" aria-hidden="true"/>复制工程</ContextMenu.Item><ContextMenu.Item disabled={disabled} onSelect={onExport} className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden focus:bg-accent data-[disabled]:opacity-50"><Download className="size-4" aria-hidden="true"/>导出工程</ContextMenu.Item><ContextMenu.Item disabled={disabled} onSelect={onDelete} className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-destructive outline-hidden focus:bg-accent data-[disabled]:opacity-50"><Trash2 className="size-4" aria-hidden="true"/>删除工程</ContextMenu.Item></ContextMenu.Content></ContextMenu.Portal>
  </ContextMenu.Root>
}
