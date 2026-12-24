import { useEffect, useState } from 'react'
import { addDays, format, isThisYear, isToday, isTomorrow, parseISO } from 'date-fns'
import { getCache, setCache } from './db'
import { useStore } from './store'
import { getNextEpisode, getReleases, TMDbError } from './tmdb'
import { countryOf, dayKey, mapLimit } from './utils'
import type { LibraryEntry, TMDbMovie, TMDbTV } from '../types'

/** What TMDb last said about a show's next episode or a film's release. Days are "YYYY-MM-DD". */
export interface Upcoming {
  askAgain: string     // the day this answer is too old to go by
  day?: string         // absent when nothing is coming, empty for a film announced without a date
  episode?: string     // "2:5"
  name?: string        // of the episode
  network?: string
  release?: string     // how the film comes out
}

export type Known = Record<string, Upcoming>   // by library id

const inDays = (n: number): string => dayKey(addDays(new Date(), n))

export function nextEpisode(
  { status, networks, next_episode_to_air: ep }: Pick<TMDbTV, 'status' | 'networks' | 'next_episode_to_air'>,
): Upcoming {
  if (!ep?.air_date) return { askAgain: inDays(status === 'Ended' || status === 'Canceled' ? 30 : 1) }
  return {
    // TMDb can take hours to move on from yesterday's episode.
    askAgain: inDays(ep.air_date < dayKey() ? 0 : 1),
    day: ep.air_date,
    episode: `${ep.season_number}:${ep.episode_number}`,
    // TMDb calls an episode without a title "Episode 5", which S2E5 says already.
    name: /^Episode \d+$/.test(ep.name) ? undefined : ep.name,
    network: networks?.[0]?.name,
  }
}

const RELEASES: Record<number, string> = {
  2: 'In some cinemas', 3: 'In cinemas', 4: 'Digital', 5: 'On disc', 6: 'On TV',
}

/**
 * A film comes out on its first day in cinemas, online or on disc in the user's country.
 * A limited run or TV counts only when there is none of those, a premiere never. TMDb's
 * general date is for films without any date in that country.
 */
export function nextRelease(
  { status, release_date, releases }: Pick<TMDbMovie, 'status' | 'release_date' | 'releases'>,
): Upcoming {
  const first = (...types: number[]) => releases
    .filter((r) => types.includes(r.type))
    .sort((a, b) => a.release_date.localeCompare(b.release_date))[0]
  const release = first(3, 4, 5) ?? first(2, 6)
  // Sent as midnight UTC, which is still the day before in America: go by the day alone.
  const date = (release?.release_date ?? release_date ?? '').slice(0, 10)
  // On a film that is still being made these two stand for "some day that year".
  const onlyYear = /-(12-31|01-01)$/.test(date) && status !== 'Post Production' && status !== 'Released'
  const day = onlyYear ? '' : date
  if (status === 'Canceled' || (day ? day < dayKey() : status === 'Released')) return { askAgain: inDays(30) }
  return {
    askAgain: inDays(day && day <= inDays(30) ? 1 : 7),
    day,
    release: day && (release ? RELEASES[release.type] : 'Comes out'),
  }
}

const canComeUp = (e: LibraryEntry): boolean =>
  e.mediaType === 'movie' ? e.status === 'watchlist' : e.status !== 'dropped'

export interface Coming { entry: LibraryEntry; next: Upcoming }

/** What is still to come and not watched yet, in order. Films without a date are last. */
export function comingUp(library: Record<string, LibraryEntry>, known: Known): Coming[] {
  const rank = ({ entry, next }: Coming): string => `${next.day || '9999'} ${entry.title}`
  return Object.values(library)
    .map((entry) => ({ entry, next: known[entry.id] }))
    .filter(({ entry, next }) => next?.day !== undefined && canComeUp(entry)
      && (!next.day || next.day >= dayKey()) && !entry.tvProgress?.[next.episode ?? '']?.watchedAt)
    .sort((a, b) => rank(a).localeCompare(rank(b)))
}

function dayHeading(day: string | undefined): string {
  if (!day) return 'No date yet'
  const d = parseISO(day)
  if (isToday(d)) return 'Today'
  if (isTomorrow(d)) return 'Tomorrow'
  return format(d, isThisYear(d) ? 'EEEE, MMMM d' : 'EEEE, MMMM d, yyyy')
}

export function groupByDay(items: Coming[]): Array<[heading: string, items: Coming[]]> {
  const groups = new Map<string, Coming[]>()
  for (const item of items) {
    const heading = dayHeading(item.next.day)
    groups.set(heading, [...(groups.get(heading) ?? []), item])
  }
  return [...groups]
}

async function ask({ mediaType, tmdbId }: LibraryEntry): Promise<Upcoming> {
  try {
    return mediaType === 'movie' ? nextRelease(await getReleases(tmdbId)) : nextEpisode(await getNextEpisode(tmdbId))
  } catch (e) {
    // TMDb no longer has this title, so nothing is coming.
    if (e instanceof TMDbError && e.status === 404) return { askAgain: inDays(30) }
    throw e
  }
}

const AT_ONCE = 4
const KEEP_MS = 30 * 24 * 60 * 60 * 1000   // no answer is good for longer

/**
 * What is coming for the titles in the library: at once as far as it is known, and then
 * with each answer while TMDb is asked about the rest. Leaving the page stops that. Every
 * answer is kept as it comes in, so the next visit goes on from there.
 */
export function useUpcoming() {
  const country = useStore(s => countryOf(s.settings))
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{
    known: Known | null; checking: { done: number; total: number } | null; error: string | null
  }>({ known: null, checking: null, error: null })

  useEffect(() => {
    let left = false
    const check = async (): Promise<void> => {
      const key = `tmdb:/upcoming:${JSON.stringify({ country })}`
      let known = await getCache<Known>(key) ?? {}
      const due = Object.values(useStore.getState().library)
        .filter((e) => canComeUp(e) && (known[e.id]?.askAgain ?? '') <= dayKey())
      let done = 0
      let error: string | null = null
      let failedInARow = 0
      const show = (checking: boolean): void => {
        if (left) return
        setState({
          known,
          checking: checking ? { done, total: due.length } : null,
          error: checking ? null : error,
        })
      }
      show(due.length > 0)
      await mapLimit(due, AT_ONCE, async (entry) => {
        // This many failures in a row mean there is no connection, not that a title is a problem.
        if (left || failedInARow >= AT_ONCE) return
        try {
          const next = await ask(entry)
          if (left) return
          known = { ...known, [entry.id]: next }
          setCache(key, known, KEEP_MS)
          failedInARow = 0
        } catch (e) {
          error = e instanceof Error ? e.message : String(e)
          failedInARow++
        }
        done++
        show(true)
      })
      show(false)
    }
    void check()
    return () => { left = true }
  }, [country, attempt])

  return { ...state, retry: () => setAttempt((n) => n + 1) }
}
