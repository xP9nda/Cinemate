import { entryLastWatchedAt, isSeen } from './mediaStats'
import { convertRating } from './utils'
import type { LibraryEntry, RatingSystem, TMDbSearchResult } from '../types'

const LIKED = 7        // and up, out of 10
const POOL = 40        // the user's top titles
const SOURCES = 12     // how many of those get a turn each day
const MIN_VOTES = 50   // as on Discover

/** A title from the library that suggestions are based on. */
export interface Source {
  entry: LibraryEntry
  weight: number   // the user's rating out of 10, or just under a liked one when they only watched it
}

export interface Suggestion {
  item: TMDbSearchResult
  reason: string
}

/** Looks random, but the same text always gives the same number (FNV-1a). */
const hash = (text: string): number =>
  [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261)

/**
 * The titles to base a day's suggestions on, best rated first. They are taken from the
 * user's top titles: the best rated ones, topped up with the last watched ones if too few
 * are rated. Others get their turn each day, and within a day nothing changes.
 */
export function sourcesFor(day: string, library: LibraryEntry[], system: RatingSystem): Source[] {
  const liked = library
    .map((entry) => ({ entry, weight: convertRating(entry.userRating ?? 0, system, '10star') }))
    .filter((s) => s.weight >= LIKED)
    .sort((a, b) => b.weight - a.weight || (b.entry.userRatingAt ?? 0) - (a.entry.userRatingAt ?? 0))
  const watched = library
    .filter((e) => e.userRating == null && isSeen(e))
    .map((entry) => ({ entry, weight: LIKED - 1, at: entryLastWatchedAt(entry) }))
    .sort((a, b) => b.at - a.at)
  // Divided by its weight, so the better a title is rated, the more often it gets a turn.
  const turn = ({ entry, weight }: Source): number => hash(day + entry.id) / weight ** 2
  return [...liked, ...watched].slice(0, POOL)
    .sort((a, b) => turn(a) - turn(b)).slice(0, SOURCES)
    .sort((a, b) => b.weight - a.weight)
}

/**
 * What TMDb recommends for each source, put together, best first. A title counts for more
 * the better its source is rated and the higher TMDb puts it, and every source adds to it.
 */
export function suggestionsFrom(answers: Array<{ source: Source; items: TMDbSearchResult[] }>): Suggestion[] {
  const found = new Map<string, Suggestion & { score: number }>()
  for (const { source: { entry, weight }, items } of answers) {
    items.forEach((item, place) => {
      if ((item.vote_count ?? 0) < MIN_VOTES) return
      const key = `${item.media_type}:${item.id}`
      const known = found.get(key)
      found.set(key, {
        item,
        reason: known?.reason ?? `Because you ${entry.userRating == null ? 'watched' : 'liked'} ${entry.title}`,
        score: (known?.score ?? 0) + weight / (place + 3),
      })
    })
  }
  return [...found.values()].sort((a, b) => b.score - a.score)
}

/** Whether a TMDb result is in the library, where a show can be a TV show or anime. */
export function inLibrary(library: Record<string, LibraryEntry>, { media_type, id }: TMDbSearchResult): boolean {
  return media_type === 'movie' ? `movie:${id}` in library : `tv:${id}` in library || `anime:${id}` in library
}
