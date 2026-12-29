import { useEffect, useMemo, useState } from 'react'
import { Tv, Check, Ban, AlertTriangle } from 'lucide-react'
import { getSeason, getTV } from '../../lib/tmdb'
import { useStore } from '../../lib/store'
import { isEpisodeRewatch } from '../../lib/plays'
import { watchedEpisodeCount } from '../../lib/mediaStats'
import { cn, dayKey, episodeLabel, posterUrl } from '../../lib/utils'
import { LogEntryModal } from './LogEntryModal'
import { HoverTooltip } from '../ui/tooltip'
import { toast } from 'sonner'
import type { LibraryEntry, EpisodeProgress, WatchHistoryEntry } from '../../types'

/** The episode after the last one watched, leaving out specials. TMDb decides whether it exists. */
function guessNextEp(tvProgress: Record<string, EpisodeProgress> | null): { season: number; episode: number } {
  const [last] = Object.entries(tvProgress ?? {})
    .filter(([key, p]) => p.watchedAt && !key.startsWith('0:'))
    .map(([key]) => key.split(':').map(Number))
    .sort(([s1, e1], [s2, e2]) => s2 - s1 || e2 - e1)
  return last ? { season: last[0], episode: last[1] + 1 } : { season: 1, episode: 1 }
}

interface NextEpInfo {
  season: number
  episode: number
  title: string | null
  airDate: string | null
}

/** A round button in the corner of a poster, there while the pointer is on the card. */
export const POSTER_BUTTON = 'absolute top-2 z-10 h-7 w-7 rounded-full border-2 border-white/50 bg-black/50 backdrop-blur-sm flex items-center justify-center transition-all opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:border-destructive hover:bg-destructive/40 cursor-pointer'

interface ContinueWatchingCardProps {
  entry: LibraryEntry
  onNavigate: (path: string, extraState?: Record<string, unknown>) => void
  width?: number
}

export function ContinueWatchingCard({ entry, onNavigate, width = 144 }: ContinueWatchingCardProps) {
  const dropMedia = useStore(s => s.dropMedia)
  const setMediaStatus = useStore(s => s.setStatus)
  const logEpisode = useStore(s => s.logEpisode)
  const reconcileCaughtUp = useStore(s => s.reconcileCaughtUp)
  const markCaughtUpAsWatched = useStore(s => s.settings.markCaughtUpAsWatched)
  const guess = useMemo(() => guessNextEp(entry.tvProgress), [entry.tvProgress])
  const [nextEp, setNextEp] = useState<NextEpInfo>({ ...guess, title: null, airDate: null })
  // 'none': every episode TMDb knows of has been watched.
  const [status, setStatus] = useState<'loading' | 'ready' | 'none' | 'error'>('loading')
  const [logModalOpen, setLogModalOpen] = useState(false)
  const [logRewatch, setLogRewatch] = useState(false)

  useEffect(() => {
    let cancelled = false
    // The first episode of a season that comes at or after the guess.
    const nextIn = async (season: number): Promise<NextEpInfo | undefined> => {
      const { episodes } = await getSeason(entry.tmdbId, season)
      const ep = episodes.find((e) => season > guess.season || e.episode_number >= guess.episode)
      return ep && { season, episode: ep.episode_number, title: ep.name, airDate: ep.air_date }
    }
    const load = async () => {
      setStatus('loading')
      try {
        let next = await nextIn(guess.season)
        if (!next) {
          const { seasons = [] } = await getTV(entry.tmdbId)
          for (const { season_number } of seasons) {
            if (season_number > guess.season) next ??= await nextIn(season_number)
          }
        }
        if (cancelled) return
        if (next) setNextEp(next)
        setStatus(next ? 'ready' : 'none')
      } catch {
        if (!cancelled) setStatus('error')
      }
    }
    load()
    return () => { cancelled = true }
  }, [entry.tmdbId, guess.season, guess.episode])

  // When the resolved next-up episode hasn't aired yet, the user has watched
  // everything available. Ask the store to settle the show's status: with
  // markCaughtUpAsWatched on it flips to 'watched' and drops out of Continue
  // Watching / In Progress; otherwise it's a no-op and the card stays. Re-checked
  // on each resolution because "caught up" depends on today's date, not just the
  // state captured when the last episode was logged.
  useEffect(() => {
    if (!markCaughtUpAsWatched) return
    const unaired = status === 'ready' && (!nextEp.airDate || nextEp.airDate > dayKey())
    if (unaired || status === 'none') void reconcileCaughtUp(entry)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, nextEp.airDate, markCaughtUpAsWatched, entry.id])

  const watchedCount = watchedEpisodeCount(entry)

  const epCode = `S${String(nextEp.season).padStart(2, '0')} E${String(nextEp.episode).padStart(2, '0')}`
  const episodeKey = `${nextEp.season}:${nextEp.episode}`
  const episodeTitle = `${episodeLabel(episodeKey)}${nextEp.title ? ': ' + nextEp.title : ''}`
  const canLog = status === 'loading' || status === 'ready'
  const logLabel = canLog
    ? `Mark ${episodeLabel(episodeKey)} as watched`
    : status === 'none' ? 'No next episode yet' : "Couldn't determine next episode"

  const handleDrop = async (e: React.MouseEvent) => {
    e.stopPropagation()
    await dropMedia(entry)
    toast.success(`${entry.title} dropped`, {
      action: {
        label: 'Undo',
        onClick: () => setMediaStatus(entry, 'in_progress')
      }
    })
  }

  // Seed the modal's Rewatch toggle the way the detail page does: an episode the
  // user has already logged (or is re-logging mid-rewatch) is flagged a rewatch.
  // Read from getState() at open time so the card doesn't subscribe to the whole
  // watch history and re-render on every log.
  const openLogModal = () => {
    setLogRewatch(isEpisodeRewatch(useStore.getState().watchHistory, entry.id, episodeKey, entry.tvProgress))
    setLogModalOpen(true)
  }

  // Routes through the single source of truth so logging the next episode here
  // recomputes the show's status exactly like the detail page does - finishing
  // (or catching up on) a show now marks it watched and clears the watchlist.
  const handleEpisodeSaved = async (histEntry: WatchHistoryEntry) => {
    await logEpisode(entry, histEntry)
  }

  return (
    <>
      <div
        className="flex-shrink-0 group cursor-pointer"
        style={{ width }}
        onClick={() => onNavigate(`/detail/${entry.mediaType}/${entry.tmdbId}`, canLog ? { scrollToEpisode: nextEp } : undefined)}
      >
        <div className="relative w-full aspect-[2/3] rounded-lg overflow-hidden bg-secondary ring-1 ring-border/40 group-hover:ring-primary/50 transition-all duration-200">
          {entry.posterPath ? (
            <img
              src={posterUrl(entry.posterPath, 'w500')}
              alt={entry.title}
              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
              loading="lazy"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Tv className="h-8 w-8 text-muted-foreground/30" />
            </div>
          )}
          {/* Checkbox to log next episode - disabled when there is none, or it can't be found */}
          <HoverTooltip label={logLabel}>
            <button
              className={cn(
                'absolute top-2 right-2 z-10 h-7 w-7 rounded-full border-2 border-white/50 bg-black/50 backdrop-blur-sm flex items-center justify-center transition-all',
                canLog
                  ? 'hover:border-primary hover:bg-primary/30 cursor-pointer'
                  : 'opacity-40 cursor-not-allowed'
              )}
              aria-disabled={status !== 'ready'}
              onClick={(e) => { e.stopPropagation(); if (status === 'ready') openLogModal() }}
              aria-label={`${entry.title}: ${logLabel}`}
            >
              <Check className="h-3.5 w-3.5 text-white/70" />
            </button>
          </HoverTooltip>
          {/* Drop show - revealed on hover, tailored to the Up Next schema */}
          <HoverTooltip label="Drop show">
            <button
              className={cn(POSTER_BUTTON, 'left-2')}
              onClick={handleDrop}
              aria-label={`Drop ${entry.title}`}
            >
              <Ban className="h-3.5 w-3.5 text-white/70" />
            </button>
          </HoverTooltip>
          {/* Gradient overlay - all text lives here */}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/75 to-transparent pt-12 pb-2.5 px-2.5 flex flex-col gap-0.5">
            {/* A click on it reaches the card, which makes this how the keyboard opens the show. */}
            <button className="text-[11px] font-semibold text-white text-left leading-tight cursor-pointer">
              <span className="line-clamp-2">{entry.title}</span>
            </button>
            {status === 'error' ? (
              <p className="text-[10px] font-medium text-warning truncate leading-tight flex items-center gap-1">
                <AlertTriangle className="h-2.5 w-2.5 shrink-0" /> Up Next: Error retrieving info
              </p>
            ) : (
              <p className="text-[10px] font-medium text-primary truncate leading-tight">
                {status === 'none' ? 'Caught up' : `Up Next: ${epCode}`}
              </p>
            )}
            <p className="text-[10px] text-white/50 leading-tight">{watchedCount} ep{watchedCount !== 1 ? 's' : ''} watched</p>
          </div>
        </div>
      </div>

      {logModalOpen && (
        <LogEntryModal
          open={logModalOpen}
          onClose={() => setLogModalOpen(false)}
          mediaId={entry.id}
          mediaTitle={entry.title}
          episodeKey={episodeKey}
          episodeTitle={episodeTitle}
          defaultRewatch={logRewatch}
          onSaved={handleEpisodeSaved}
        />
      )}
    </>
  )
}

