import { memo, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { airedEpisodes, catalogFromSeasons } from '../../lib/mediaActions'
import { useStore } from '../../lib/store'
import { cn, convertRating, episodeLabel, fmtScore, readChoice } from '../../lib/utils'
import { Button } from '../ui/button'
import type { LibraryEntry, TMDbEpisode, TMDbSeason } from '../../types'

const OPEN_LS_KEY = 'cinemate-detail-ratings'

// Low to high, `from` is out of 10. Brown to gold like the rating stars; every step is lighter
// than the one before, so colour-blind people can tell them apart too. Close together around
// 7 to 8.5, where most TMDb scores are.
const STEPS = [
  { from: 0,   look: 'bg-[#552109] dark:bg-[#87451a] text-white' },
  { from: 6,   look: 'bg-[#783403] dark:bg-[#a65d1f] text-white' },
  { from: 7,   look: 'bg-[#984d01] dark:bg-[#c47a29] text-white dark:text-black' },
  { from: 7.5, look: 'bg-[#b66805] dark:bg-[#e09833] text-black' },
  { from: 8,   look: 'bg-[#d48601] dark:bg-[#f9ba41] text-black' },
  { from: 8.5, look: 'bg-[#efa511] dark:bg-[#ffe4a2] text-black' },
]

const keyOf = (ep: TMDbEpisode): string => `${ep.season_number}:${ep.episode_number}`

interface Tip { text: string; x: number; y: number }

interface SeasonRowProps {
  season: TMDbSeason
  scores: Map<string, number>
  yours: boolean
  progress: LibraryEntry['tvProgress'] | undefined
  onHover: (tip: Tip | null) => void
}

// Memoised: a show can have a thousand squares, and hovering one changes none of them.
const SeasonRow = memo(function SeasonRow({ season, scores, yours, progress, onHover }: SeasonRowProps) {
  const { ratingSystem, spoilerProtection } = useStore(s => s.settings)
  const [revealed, setRevealed] = useState(false)
  const print = (score: number): string => fmtScore(score, ratingSystem).split('/')[0]

  const known = season.episodes.flatMap((ep) => scores.get(keyOf(ep)) ?? [])
  const average = known.length > 0 ? print(known.reduce((sum, s) => sum + s, 0) / known.length) : ''
  const hidden = spoilerProtection.ratings && !revealed && known.length > 0

  return (
    <>
      <span aria-hidden className="text-xs leading-7 text-muted-foreground tabular-nums">S{season.season_number}</span>
      <ul
        aria-label={`Season ${season.season_number}${average && `, average ${average}`}`}
        aria-hidden={hidden}
        className="flex flex-wrap gap-0.5"
      >
        {season.episodes.map((ep) => {
          const key = keyOf(ep)
          const score = hidden ? undefined : scores.get(key)
          // The user's own ratings are whole or half, so they go without ".0".
          const text = score === undefined ? '' : yours ? String(Number(print(score))) : print(score)
          // By the number on screen, so that two squares with the same one never differ.
          const outOf10 = Number(text) * (ratingSystem === '5star' ? 2 : 1)
          return (
            <li
              key={ep.id}
              onMouseEnter={(e) => {
                const box = e.currentTarget.getBoundingClientRect()
                const title = spoilerProtection.episodeTitles && !progress?.[key]?.watchedAt ? '' : `: ${ep.name}`
                const votes = yours || !ep.vote_count ? '' : ` (${ep.vote_count.toLocaleString()} vote${ep.vote_count === 1 ? '' : 's'})`
                onHover({
                  text: `${episodeLabel(key)}${title}${text && `, ${text}${votes}`}`,
                  x: box.left + box.width / 2,
                  y: box.top,
                })
              }}
              onMouseLeave={() => onHover(null)}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded text-[11px] font-medium tabular-nums hover:ring-1 hover:ring-foreground',
                text ? STEPS.findLast((s) => outOf10 >= s.from)!.look : 'bg-secondary'
              )}
            >
              <span className="sr-only">Episode {ep.episode_number}: {text ? '' : 'no rating'}</span>
              {text}
            </li>
          )
        })}
      </ul>
      {hidden ? (
        <button
          onClick={() => setRevealed(true)}
          aria-label={`Show the ratings of season ${season.season_number}`}
          className="self-start text-xs leading-7 text-muted-foreground underline underline-offset-2 hover:text-foreground transition-colors cursor-pointer"
        >
          Show
        </button>
      ) : (
        <span aria-hidden className="text-xs leading-7 font-semibold tabular-nums">{average}</span>
      )}
    </>
  )
})

/** Fold-out with a coloured square per episode, season by season. Nothing at all for a show without a single score. */
export function EpisodeRatings({ seasons, progress }: {
  seasons: TMDbSeason[]
  progress: LibraryEntry['tvProgress'] | undefined
}) {
  const ratingSystem = useStore(s => s.settings.ratingSystem)
  const [open, setOpen] = useState(() => readChoice(OPEN_LS_KEY, ['open', 'closed'], 'closed') === 'open')
  const [picked, setPicked] = useState<'TMDb' | 'Yours' | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  useEffect(() => { localStorage.setItem(OPEN_LS_KEY, open ? 'open' : 'closed') }, [open])

  // Out of 10, by episode; one without a score isn't in there.
  const { tmdb, own } = useMemo(() => {
    const aired = new Set(airedEpisodes(catalogFromSeasons(seasons)).map((e) => e.key))
    const tmdb = new Map<string, number>(), own = new Map<string, number>()
    for (const ep of seasons.flatMap((s) => s.episodes)) {
      const key = keyOf(ep)
      const rating = progress?.[key]?.rating
      if (ep.vote_average > 0 && aired.has(key)) tmdb.set(key, ep.vote_average)
      if (rating != null) own.set(key, convertRating(rating, ratingSystem, '10star'))
    }
    return { tmdb, own }
  }, [seasons, progress, ratingSystem])

  if (tmdb.size + own.size === 0) return null
  const source = own.size === 0 ? 'TMDb' : picked ?? (tmdb.size > 0 ? 'TMDb' : 'Yours')

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-6 gap-1 px-2"
        aria-expanded={open}
        onClick={() => { setOpen(!open); setTip(null) }}
      >
        Ratings
        {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
      </Button>
      {open && (
        <div className="mt-3 w-full rounded-lg border border-border/50 bg-card p-3">
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            {own.size > 0 && (
              <div className="flex gap-0.5 rounded-md border border-border/40 bg-secondary/60 p-0.5">
                {(['TMDb', 'Yours'] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => setPicked(s)}
                    aria-pressed={source === s}
                    className={cn(
                      'cursor-pointer rounded-sm px-2 py-0.5 text-xs transition-colors',
                      source === s
                        ? 'bg-card text-foreground shadow-sm ring-1 ring-border/60'
                        : 'text-muted-foreground hover:bg-card/40 hover:text-foreground'
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            <div aria-hidden className="flex items-center gap-1 text-[10px] text-muted-foreground">
              Low
              {STEPS.map((s) => <span key={s.from} className={cn('h-2.5 w-2.5 rounded-[2px]', s.look)} />)}
              High
            </div>
          </div>
          <div className="grid w-fit max-w-full grid-cols-[auto_1fr_auto] gap-x-2.5 gap-y-1.5">
            <span aria-hidden className="col-start-3 text-[10px] leading-none text-muted-foreground">avg</span>
            {seasons.map((season) => (
              <SeasonRow
                key={season.season_number}
                season={season}
                scores={source === 'Yours' ? own : tmdb}
                yours={source === 'Yours'}
                progress={progress}
                onHover={setTip}
              />
            ))}
          </div>
          {tip && createPortal(
            <div
              className="pointer-events-none fixed z-50 w-max max-w-sm rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md"
              // Shifted left by how far right it is, so it always stays inside the window.
              style={{ left: tip.x, top: tip.y - 4, transform: `translate(-${100 * tip.x / window.innerWidth}%, -100%)` }}
            >
              {tip.text}
            </div>,
            document.body
          )}
        </div>
      )}
    </>
  )
}
