import { useEffect, useState } from 'react'
import { getScores, type SiteScores } from '../../lib/omdb'
import { useStore } from '../../lib/store'
import { cn } from '../../lib/utils'
import { Skeleton } from '../ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { SpoilerText } from './SpoilerText'

/** What IMDb, Rotten Tomatoes and Metacritic make of a title. Only for users with an OMDb key. */
export function OtherScores({ imdbId, film }: { imdbId?: string | null; film: boolean }) {
  const { omdbKey, spoilerProtection } = useStore(s => s.settings)
  const [scores, setScores] = useState<SiteScores | null>()   // undefined until there is an answer

  useEffect(() => {
    if (!omdbKey || !imdbId) return
    let current = true
    getScores(omdbKey, imdbId).then((found) => { if (current) setScores(found) })
    return () => { current = false }
  }, [omdbKey, imdbId])

  if (!omdbKey || !imdbId || scores === null) return null
  // As wide as what usually comes, so the rest of the row stays put: a show only has an IMDb score there.
  if (!scores) return <Skeleton className={cn('h-4 my-0.5', film ? 'w-48' : 'w-14')} />

  const votes = scores.imdbVotes ? ` (${scores.imdbVotes.toLocaleString()} votes)` : ''
  return (
    <>
      {[
        { label: 'IMDb', score: scores.imdb, site: 'IMDb rating', detail: ` / 10${votes}` },
        { label: 'RT', score: scores.rottenTomatoes, site: 'Rotten Tomatoes', detail: ' of critic reviews are positive' },
        { label: 'Metacritic', score: scores.metacritic, site: 'Metacritic', detail: ' / 100' },
      ].map(({ label, score, site, detail }) => score && (
        <Tooltip key={label}>
          <TooltipTrigger asChild>
            <span className="inline-flex items-baseline gap-1 cursor-default">
              <span className="text-xs">{label}</span>
              <SpoilerText blur={spoilerProtection.ratings}>{score}</SpoilerText>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="space-y-1">
            <p className="font-medium text-xs">{site}</p>
            {!spoilerProtection.ratings && <p className="text-xs opacity-70">{score}{detail}</p>}
          </TooltipContent>
        </Tooltip>
      ))}
    </>
  )
}
