import { useEffect, useState } from 'react'
import { Star } from 'lucide-react'
import { getScores, type SiteScores } from '../../lib/omdb'
import { useStore } from '../../lib/store'
import { cn, fmtScore, fmtVotes } from '../../lib/utils'
import { Skeleton } from '../ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { SpoilerText } from './SpoilerText'

/**
 * TMDb's score of a title, a season or an episode. Blurred when ratings are spoilers;
 * the tooltip then leaves the number out too.
 */
export function CommunityScore({ score, votes, label = 'TMDb community rating', detail = '', starClassName = 'h-3 w-3 fill-warning text-warning' }: {
  score: number
  votes?: number
  label?: string
  detail?: string
  starClassName?: string
}) {
  const { ratingSystem, spoilerProtection } = useStore(s => s.settings)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 cursor-default">
          <Star className={starClassName} />
          <SpoilerText blur={spoilerProtection.ratings}>{fmtScore(score, ratingSystem)}</SpoilerText>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="space-y-1">
        <p className="font-medium text-xs">{label}</p>
        {!spoilerProtection.ratings && (
          <p className="text-xs opacity-70">
            {score.toFixed(1)} / 10{detail}{votes ? ` (${fmtVotes(votes)})` : ''}
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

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

  const votes = scores.imdbVotes ? ` (${fmtVotes(scores.imdbVotes)})` : ''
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
