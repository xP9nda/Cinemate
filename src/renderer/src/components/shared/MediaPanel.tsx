import { useEffect, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ArrowRight, X } from 'lucide-react'
import { getMovie, getTV } from '../../lib/tmdb'
import { keyCrewGroups } from '../../lib/credits'
import { useStore } from '../../lib/store'
import { backdropUrl, fmtRating, fmtRuntime, mediaLabel, posterUrl, statusLabel } from '../../lib/utils'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle } from '../ui/dialog'
import { Skeleton } from '../ui/skeleton'
import { CommunityScore, OtherScores } from './OtherScores'
import { AgeRating } from './ReleaseFacts'
import { SpoilerText } from './SpoilerText'
import { WhereToWatch } from './WhereToWatch'
import type { MediaTarget } from '../../lib/mediaActions'
import type { LibraryEntry, TMDbMovie, TMDbTV } from '../../types'

interface MediaPanelProps {
  target: MediaTarget
  entry?: LibraryEntry
  onOpenPage: () => void
}

/** The short version of a title's page, slid in from the right. */
export function MediaPanel({ open, onClose, ...props }: MediaPanelProps & { open: boolean; onClose: () => void }) {
  return (
    // React hands clicks in the panel to the card it belongs to, which would open the page.
    <div className="contents" onClick={(e) => e.stopPropagation()}>
      <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
        <DialogPortal>
          <DialogOverlay />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="fixed right-0 bottom-0 top-[var(--titlebar-height)] z-50 flex w-96 max-w-full flex-col border-l border-border bg-card shadow-xl outline-none duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:pointer-events-none data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right"
          >
            <PanelBody {...props} onOpenPage={() => { onClose(); props.onOpenPage() }} />
            <DialogClose asChild>
              <Button size="icon-sm" variant="ghost" className="absolute right-3 top-3 bg-black/50 text-white hover:bg-black/70 hover:text-white" aria-label="Close">
                <X className="h-4 w-4" />
              </Button>
            </DialogClose>
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
    </div>
  )
}

function PanelBody({ target, entry, onOpenPage }: MediaPanelProps) {
  const { mediaType, tmdbId, title } = target
  const { ratingSystem, spoilerProtection } = useStore(s => s.settings)
  const [movie, setMovie] = useState<TMDbMovie | null>(null)
  const [tv, setTV] = useState<TMDbTV | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    const load = mediaType === 'movie'
      ? getMovie(tmdbId).then((data) => { if (current) setMovie(data) })
      : getTV(tmdbId).then((data) => { if (current) setTV(data) })
    load.catch((e) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [mediaType, tmdbId])

  const details = movie ?? tv
  const backdrop = backdropUrl(details?.backdrop_path ?? target.backdropPath, 'w780')
  const poster = posterUrl(details?.poster_path ?? target.posterPath, 'w300')
  const facts = [
    mediaLabel(mediaType),
    target.releaseYear,
    movie?.runtime ? fmtRuntime(movie.runtime) : null,
    tv && `${tv.number_of_seasons}S / ${tv.number_of_episodes}E`,
  ].filter(Boolean)
  const credits = [
    ...keyCrewGroups(details?.credits?.crew, tv?.created_by).slice(0, 2),
    { label: 'Cast', people: (details?.credits?.cast ?? []).slice(0, 5) },
  ].filter((g) => g.people.length > 0)

  return (
    <>
      <div className="flex-1 overflow-y-auto">
        <div className="relative h-44 bg-secondary bg-cover bg-center" style={backdrop ? { backgroundImage: `url(${backdrop})` } : undefined}>
          <div className="absolute inset-0 bg-gradient-to-t from-card to-transparent" />
        </div>

        <div className="relative -mt-16 space-y-4 px-5 pb-5">
          <div className="flex items-end gap-4">
            {poster && <img src={poster} alt="" className="w-24 flex-shrink-0 rounded-lg shadow-xl ring-1 ring-border" />}
            <div className="min-w-0">
              <DialogTitle className="font-serif text-xl font-normal leading-tight break-words">{title}</DialogTitle>
              <div className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                {facts.map((fact) => <span key={fact}>{fact}</span>)}
              </div>
            </div>
          </div>

          {entry && (
            <div className="flex items-center gap-2 text-sm">
              <Badge variant={entry.status === 'watched' ? 'success' : entry.status === 'in_progress' ? 'warning' : 'secondary'}>
                {statusLabel(entry.status)}
              </Badge>
              {entry.userRating != null && <span className="text-warning">Your rating: {fmtRating(entry.userRating, ratingSystem)}</span>}
            </div>
          )}

          {error && <p className="text-sm text-muted-foreground">{error}</p>}
          {!details && !error && <Skeleton className="h-48 w-full" />}
          {details && (
            <>
              <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                <AgeRating rating={details.age_rating} />
                {details.vote_average > 0 && <CommunityScore score={details.vote_average} votes={details.vote_count} />}
                <OtherScores imdbId={movie?.imdb_id ?? details.external_ids?.imdb_id} film={!!movie} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {details.genres.map((g) => <Badge key={g.id} variant="outline" className="text-xs">{g.name}</Badge>)}
              </div>
              <SpoilerText
                blur={spoilerProtection.mediaDescriptions && (!entry || entry.status === 'watchlist')}
                className="block text-sm leading-relaxed text-muted-foreground break-words"
              >
                {details.overview || 'No overview available.'}
              </SpoilerText>
              <dl className="space-y-2 text-sm">
                {credits.map(({ label, people }) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd>{people.map((p) => p.name).join(', ')}</dd>
                  </div>
                ))}
              </dl>
              <WhereToWatch watch={details.watch} releaseDate={movie?.release_date ?? tv?.first_air_date} />
            </>
          )}
        </div>
      </div>

      <div className="border-t border-border p-4">
        <Button className="w-full gap-1.5" onClick={onOpenPage}>
          Open Full Page <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </>
  )
}
