import { differenceInCalendarDays, parseISO } from 'date-fns'
import { dayKey, episodeLabel, fmtDate } from './utils'
import type { TMDbEpisode, TMDbMovie, TMDbSearchResult } from '../types'

const RELATIVE_DAY = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

const RELEASES: Record<number, string> = { 2: 'In some cinemas', 3: 'In cinemas', 4: 'Digital release' }

type Film = Pick<TMDbMovie, 'status' | 'releases' | 'release_date'>

/**
 * How and on what day a film comes out, from today on: null when it is out or canceled, and
 * an empty day when there is no date yet. Its first day in cinemas or online in the user's
 * country decides, a limited run only when there is neither, and TMDb's general date when the
 * country has nothing. Premieres are for a festival, and old films keep getting new discs.
 */
export function comingRelease({ status, releases, release_date }: Film): { how: string; day: string } | null {
  const first = (...types: number[]) => releases
    .filter((r) => types.includes(r.type))
    .sort((a, b) => a.release_date.localeCompare(b.release_date) || a.type - b.type)[0]
  const release = first(3, 4) ?? first(2)
  // Cut to the day: TMDb adds midnight UTC, which is still the day before in America.
  const date = (release?.release_date ?? release_date ?? '').slice(0, 10)
  // On a film that is still being made these two stand for "some day that year".
  const onlyYear = /-(12-31|01-01)$/.test(date) && status !== 'Post Production' && status !== 'Released'
  const day = onlyYear ? '' : date
  if (status === 'Canceled' || (day ? day < dayKey() : status === 'Released')) return null
  return { how: release ? RELEASES[release.type] : 'Comes out', day }
}

/** "In cinemas on January 5, 2027" for a film that isn't out yet and has a date, else null. */
export function upcomingRelease(film: Film): string | null {
  const next = comingRelease(film)
  return next && next.day > dayKey() ? `${next.how} on ${fmtDate(next.day, 'MMMM d, yyyy')}` : null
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
