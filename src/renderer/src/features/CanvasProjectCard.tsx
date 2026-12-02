import { ContextMenu } from 'radix-ui'
import { MoreHorizontal, Copy, Trash2 } from 'lucide-react'
import { Button } from '../components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/dropdown-menu'

export function CanvasProjectCard({ name, disabled, onCopy, onDelete, children }: { name: string; disabled: boolean; onCopy: () => void; onDelete: () => void; children: React.ReactNode }) {
  return <ContextMenu.Root>
    <ContextMenu.Trigger asChild><div className="wb-project-card-wrap">{children}<DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className="wb-project-menu-button" aria-label={`${name}的操作`} disabled={disabled}><MoreHorizontal aria-hidden="true"/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={onCopy}><Copy aria-hidden="true"/>复制工程</DropdownMenuItem><DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true"/>删除工程</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div></ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Content className="z-50 min-w-32 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"><ContextMenu.Item disabled={disabled} onSelect={onCopy} className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden focus:bg-accent data-[disabled]:opacity-50"><Copy className="size-4" aria-hidden="true"/>复制工程</ContextMenu.Item><ContextMenu.Item disabled={disabled} onSelect={onDelete} className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-destructive outline-hidden focus:bg-accent data-[disabled]:opacity-50"><Trash2 className="size-4" aria-hidden="true"/>删除工程</ContextMenu.Item></ContextMenu.Content></ContextMenu.Portal>
  </ContextMenu.Root>
}
