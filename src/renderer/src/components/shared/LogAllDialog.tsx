import { useState } from 'react'
import { toast } from 'sonner'
import { useStore } from '../../lib/store'
import { airedEpisodes, catalogFromSeasons, type MediaTarget } from '../../lib/mediaActions'
import type { TMDbSeason } from '../../types'
import { ConfirmDialog } from './ConfirmDialog'

interface LogAllDialogProps {
  target: MediaTarget
  seasons?: TMDbSeason[]       // saves fetching them when the caller has them
  onClose: () => void
}

/** Asks, then logs every episode of a show that has aired. */
export function LogAllDialog({ target, seasons, onClose }: LogAllDialogProps) {
  const logAllEpisodes = useStore(s => s.logAllEpisodes)
  const [busy, setBusy] = useState(false)
  const count = seasons && airedEpisodes(catalogFromSeasons(seasons)).length

  const handleConfirm = async () => {
    setBusy(true)
    try {
      const logged = await logAllEpisodes(target, seasons)
      if (logged > 0) toast.success(`${logged} episode${logged !== 1 ? 's' : ''} of ${target.title} marked as watched`)
      else toast.info(`No episode of ${target.title} has aired yet`)
    } catch {
      toast.error('Failed to log episodes')
    } finally {
      onClose()
    }
  }

  return (
    <ConfirmDialog
      open
      title="Log all episodes as watched?"
      action={busy ? 'Logging...' : 'Log All Episodes'}
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      This will log every episode of <span className="font-medium text-foreground">{target.title}</span> that
      has aired{count ? ` (${count})` : ''} as watched right now. Previously logged episodes will get an additional play entry.
    </ConfirmDialog>
  )
}
