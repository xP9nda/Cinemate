import { upcomingEpisode } from '../../lib/releases'
import { useStore } from '../../lib/store'
import { cn, countryName, countryOf } from '../../lib/utils'
import { badgeVariants } from '../ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import type { TMDbLocal, TMDbMovie, TMDbTV } from '../../types'

const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })

/** The age rating, with a tooltip that says whose it is: the US one stands in for a country without. */
export function AgeRating({ rating }: { rating?: TMDbLocal['age_rating'] }) {
  const own = useStore(s => countryOf(s.settings))
  if (!rating || rating.value === 'NR') return null   // "NR" is TMDb for "no rating information"
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn(badgeVariants({ variant: 'outline' }), 'cursor-default')}>{rating.value}</span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <p className="text-xs">Age rating ({countryName(rating.country)})</p>
        {rating.country !== own && <p className="text-xs opacity-70">There is none for your country</p>}
      </TooltipContent>
    </Tooltip>
  )
}

/** Who made it, in what language, and when a show goes on. */
export function ReleaseFacts({ movie, tv }: { movie: TMDbMovie | null; tv: TMDbTV | null }) {
  const hideTitle = useStore(s => s.settings.spoilerProtection.episodeTitles)
  const makers = (movie?.production_companies ?? tv?.networks ?? []).slice(0, 2).map((m) => m.name)
  const code = (movie ?? tv)?.original_language
  const language = code && LANGUAGE_NAMES.of(code === 'cn' ? 'yue' : code)   // "cn" is TMDb's own code for Cantonese
  const next = upcomingEpisode(tv?.next_episode_to_air)

  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-muted-foreground empty:hidden">
      {makers.length > 0 && <span>{movie ? 'Studio' : 'Network'}{makers.length > 1 && 's'}: {makers.join(', ')}</span>}
      {language && <span>Original language: {language}</span>}
      {next && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="cursor-default">Next episode: {next}</span>
          </TooltipTrigger>
          {!hideTitle && <TooltipContent side="bottom">{tv!.next_episode_to_air!.name}</TooltipContent>}
        </Tooltip>
      )}
    </div>
  )
}
