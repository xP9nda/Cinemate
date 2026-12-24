import { differenceInCalendarDays, parseISO } from 'date-fns'
import { dayKey, episodeLabel, fmtDate } from './utils'
import type { TMDbEpisode, TMDbMovie, TMDbSearchResult } from '../types'

const RELATIVE_DAY = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/**
 * "In cinemas on January 5, 2027" for a film that isn't out yet, else null. The first
 * cinema or digital release in the user's country decides, or the general date when TMDb
 * has neither. Premieres are for a festival, and old films keep getting new discs.
 */
export function upcomingRelease({ releases, release_date }: Pick<TMDbMovie, 'releases' | 'release_date'>): string | null {
  const [first] = releases
    .filter((r) => r.type >= 2 && r.type <= 4)
    .sort((a, b) => a.release_date.localeCompare(b.release_date) || a.type - b.type)
  // Cut to the day: TMDb adds midnight UTC, which is still the day before in America.
  const day = (first?.release_date ?? release_date).slice(0, 10)
  if (day <= dayKey()) return null
  const how = !first ? 'Comes out' : first.type === 4 ? 'Digital release' : 'In cinemas'
  return `${how} on ${fmtDate(day, 'MMMM d, yyyy')}`
}

/** "S2E5 on Monday, January 4 (in 12 days)", or null once it has aired: TMDb's answer can be a week old. */
export function upcomingEpisode(ep: TMDbEpisode | null | undefined): string | null {
  if (!ep?.air_date || ep.air_date < dayKey()) return null
  const days = differenceInCalendarDays(parseISO(ep.air_date), new Date())
  return `${episodeLabel(`${ep.season_number}:${ep.episode_number}`)} on ${fmtDate(ep.air_date, 'EEEE, MMMM d')} (${RELATIVE_DAY.format(days, 'day')})`
}

/** Oldest first, films without a date last. */
export function inReleaseOrder(films: TMDbSearchResult[]): TMDbSearchResult[] {
  return [...films].sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'))
}
