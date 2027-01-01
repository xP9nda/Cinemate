import { useState } from 'react'
import { toast } from 'sonner'
import { useStore } from '../../lib/store'
import { airedEpisodes, catalogFromSeasons, type MediaTarget } from '../../lib/mediaActions'
import type { TMDbSeason } from '../../types'
import { Checkbox } from '../ui/checkbox'
import { ConfirmDialog } from './ConfirmDialog'

interface LogAllDialogProps {
  target: MediaTarget
  seasons?: TMDbSeason[]       // saves fetching them when the caller has them
  onClose: () => void
}

/** Asks, then logs the episodes of a show that have aired: all, or only those not watched yet. */
export function LogAllDialog({ target, seasons, onClose }: LogAllDialogProps) {
  const logAllEpisodes = useStore(s => s.logAllEpisodes)
  const [busy, setBusy] = useState(false)
  const progress = useStore(s => s.library[`${target.mediaType}:${target.tmdbId}`]?.tvProgress)
  const started = Object.values(progress ?? {}).some((p) => p.watchedAt)
  const [unwatchedOnly, setUnwatchedOnly] = useState(started)
  const count = seasons && airedEpisodes(catalogFromSeasons(seasons))
    .filter((e) => !unwatchedOnly || !progress?.[e.key]?.watchedAt).length

  const handleConfirm = async () => {
    setBusy(true)
    try {
      const logged = await logAllEpisodes(target, seasons, unwatchedOnly)
      if (logged > 0) toast.success(`${logged} episode${logged !== 1 ? 's' : ''} of ${target.title} marked as watched`)
      else toast.info(`There is no ${unwatchedOnly ? 'unwatched ' : ''}episode of ${target.title} to log`)
    } catch {
      toast.error('Failed to log episodes')
    } finally {
      onClose()
    }
  }

  return (
    <ConfirmDialog
      open
      title={unwatchedOnly ? 'Log the remaining episodes?' : 'Log all episodes as watched?'}
      action={busy ? 'Logging...' : unwatchedOnly ? 'Log Remaining Episodes' : 'Log All Episodes'}
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      <p>
        This will log every {unwatchedOnly && 'unwatched '}episode of <span className="font-medium text-foreground">{target.title}</span> that
        has aired{count !== undefined && ` (${count})`} as watched right now.
        {started && !unwatchedOnly && ' Episodes you have already watched get another play.'}
      </p>
      {started && (
        <label className="flex items-center gap-2.5 cursor-pointer text-foreground">
          <Checkbox checked={unwatchedOnly} onCheckedChange={(v) => setUnwatchedOnly(!!v)} />
          Only episodes I haven't watched
        </label>
      )}
    </ConfirmDialog>
  )
}
