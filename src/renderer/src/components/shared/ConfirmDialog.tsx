import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/button'

interface ConfirmDialogProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  action: React.ReactNode      // what the confirming button says
  destructive?: boolean
  busy?: boolean               // the action is running: nothing can be pressed or closed
  className?: string
  children: React.ReactNode
}

/** Asks before doing something: Cancel, or `action`. */
export function ConfirmDialog({
  open, onClose, onConfirm, title, action, destructive, busy, className = 'max-w-sm', children
}: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      {/* React passes clicks in here on to the card or row that opened the dialog. */}
      <DialogContent className={className} onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogDescription asChild>
          <div className="space-y-4">{children}</div>
        </DialogDescription>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={destructive ? 'destructive' : 'default'} onClick={onConfirm} disabled={busy}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
