import { useEffect, useMemo, useState } from 'react'
import { getTV, getRegularSeasons, getMovieBasic } from './tmdb'
import { mapLimit } from './utils'
import type { LibraryEntry, ListItemMeta, TMDbSeason, TMDbTV } from '../types'

// List item ids encode an episode as "libId::epKey" (e.g. "tv:1396::1:3").
// Library entries are never episode-encoded, so these are no-ops there.
export function isEpisodeItem(id: string): boolean {
  return id.includes('::')
}

export function parseEpisodeItem(id: string): { libId: string; episodeKey: string } {
  const idx = id.indexOf('::')
  return { libId: id.slice(0, idx), episodeKey: id.slice(idx + 2) }
}

/** Specials sit in season 0. Watching them never counts toward finishing a show. */
export function isSpecial(episodeKey: string): boolean {
  return episodeKey.startsWith('0:')
}

/** Average length of a show's regular episodes, or null when TMDb has none for these seasons. */
export function averageRuntime(seasons: TMDbSeason[]): number | null {
  const minutes = seasons
    .filter((s) => s.season_number > 0)
    .flatMap((s) => s.episodes.map((e) => e.runtime ?? 0))
    .filter((m) => m > 0)
  return minutes.length > 0 ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null
}

export interface ShowRuntime {
  epRuntime: Map<string, number>  // "s:e" -> runtime in minutes
  average: number                 // used for an episode TMDb has no runtime for
  minutes: number                 // the whole show (real seasons only, specials excluded)
  episodes: number
}

/**
 * A show's full runtime and episode count: the actual per-episode runtimes across the
 * real seasons, with the average for any episode TMDb has none for. `stored` is the
 * average the library already holds. Without seasons (still loading, or they failed to)
 * both totals are estimated from the show itself.
 */
export function showRuntime(tv: TMDbTV, seasons: TMDbSeason[], stored?: number | null): ShowRuntime {
  const average = stored ?? averageRuntime(seasons) ?? tv.episode_run_time?.find((r) => r > 0) ?? 0
  const epRuntime = new Map<string, number>()
  let minutes = 0
  for (const ep of seasons.flatMap((s) => s.episodes)) {
    const rt = ep.runtime && ep.runtime > 0 ? ep.runtime : average
    epRuntime.set(`${ep.season_number}:${ep.episode_number}`, rt)
    minutes += rt
  }
  if (epRuntime.size > 0) return { epRuntime, average, minutes, episodes: epRuntime.size }
  const episodes = tv.number_of_episodes ?? 0
  return { epRuntime, average, minutes: episodes * average, episodes }
}

// The part of a show the user has watched. Capped at the show's own totals, since TMDb
// can drop an episode that was already logged.
export function watchedOf(
  entry: Pick<LibraryEntry, 'tvProgress'> | undefined,
  show: ShowRuntime,
): { minutes: number; episodes: number } {
  let minutes = 0, episodes = 0
  for (const [key, p] of Object.entries(entry?.tvProgress ?? {})) {
    if (!p.watchedAt || isSpecial(key)) continue
    minutes += show.epRuntime.get(key) ?? show.average
    episodes++
  }
  return { minutes: Math.min(show.minutes, minutes), episodes: Math.min(show.episodes, episodes) }
}

export interface MediaStats {
  movieCount: number
  showCount: number
  episodeCount: number
  totalRuntime: number      // full runtime of every item (shows counted in their entirety)
  watchedRuntime: number    // runtime the user has actually watched
  remainingRuntime: number  // totalRuntime - watchedRuntime
  runtimeResolved: boolean   // false while show/movie runtimes are still being fetched
}

/**
 * Aggregate stats for a list's items. Library titles carry their own totals, kept up
 * to date on every write. A title that isn't in the library (or predates those
 * totals) has to be looked up on TMDb first, so `runtimeResolved` can lag behind.
 *
 * `itemMeta` is for items not in the library (standalone list items).
 */
export function useMediaStats(
  itemIds: string[],
  library: Record<string, LibraryEntry>,
  itemMeta?: Record<string, ListItemMeta>
): MediaStats {
  const counts = useMemo(() => {
    let movieCount = 0, showCount = 0, episodeCount = 0
    for (const itemId of itemIds) {
      if (isEpisodeItem(itemId)) { episodeCount++; continue }
      const mediaType = library[itemId]?.mediaType ?? itemMeta?.[itemId]?.mediaType
      if (mediaType === 'movie') movieCount++
      else if (mediaType != null) showCount++
    }
    return { movieCount, showCount, episodeCount }
  }, [itemIds, library, itemMeta])

  const [runtime, setRuntime] = useState({ total: 0, watched: 0, resolved: false })

  useEffect(() => {
    let cancelled = false
    let total = 0, watched = 0
    const unknown: StatsSubject[] = []
    for (const itemId of itemIds) {
      if (isEpisodeItem(itemId)) {
        const { libId, episodeKey } = parseEpisodeItem(itemId)
        const minutes = playMinutes(library[libId], episodeKey)
        total += minutes
        if (library[libId]?.tvProgress?.[episodeKey]?.watchedAt) watched += minutes
        continue
      }
      const subject = library[itemId] ?? itemMeta?.[itemId]
      const known = library[itemId]?.runtimeStats
      if (known) {
        total += known.total
        watched += known.watched
      } else if (subject) unknown.push(subject)
    }
    setRuntime({ total, watched, resolved: unknown.length === 0 })
    if (unknown.length === 0) return

    mapLimit(unknown, 4, async (subject) => {
      const stats = cancelled ? null : await computeEntryStats(subject)
      total += stats?.runtimeStats.total ?? 0
      watched += stats?.runtimeStats.watched ?? 0
    }).then(() => { if (!cancelled) setRuntime({ total, watched, resolved: true }) })
    return () => { cancelled = true }
  }, [itemIds, library, itemMeta])

  return {
    ...counts,
    totalRuntime: runtime.total,
    watchedRuntime: runtime.watched,
    remainingRuntime: Math.max(0, runtime.total - runtime.watched),
    runtimeResolved: runtime.resolved,
  }
}

type StatsSubject = Pick<LibraryEntry, 'mediaType' | 'tmdbId'>
  & Partial<Pick<LibraryEntry, 'status' | 'tvProgress' | 'runtime'>>

export interface EntryStats {
  runtime: number                                     // the movie, or an average episode
  runtimeStats: { total: number; watched: number }    // minutes
  episodeStats: { total: number; watched: number }    // counts (movies: { 0, 0 })
}

/**
 * Work out a title's runtime and its denormalised totals. Movies use the stored
 * runtime (fetched once if missing); shows sum the real per-episode runtimes (cached
 * 7 days) and count the real-season episodes against those watched, specials excluded.
 * Called on the write path (saveEntry in the store) so the result is stored alongside
 * the entry - the library never recomputes this when it's viewed. Null when TMDb can't
 * be reached or has no runtime, so real totals are never replaced by zeros.
 */
export async function computeEntryStats(entry: StatsSubject): Promise<EntryStats | null> {
  try {
    if (entry.mediaType === 'movie') {
      const runtime = entry.runtime ?? (await getMovieBasic(entry.tmdbId)).runtime
      return !runtime ? null : {
        runtime,
        runtimeStats: { total: runtime, watched: entry.status === 'watched' ? runtime : 0 },
        episodeStats: { total: 0, watched: 0 },
      }
    }
    const tv = await getTV(entry.tmdbId)
    const show = showRuntime(tv, await getRegularSeasons(tv), entry.runtime)
    if (show.minutes <= 0) return null
    const watched = watchedOf({ tvProgress: entry.tvProgress ?? null }, show)
    return {
      runtime: show.average,
      runtimeStats: { total: show.minutes, watched: watched.minutes },
      episodeStats: { total: show.episodes, watched: watched.episodes },
    }
  } catch {
    return null
  }
}

/**
 * Whether the user has actually seen a title: finished it, or is part-way
 * through it, also when it is on the watchlist for another time. A dropped one is
 * deliberately left out so an abandoned show doesn't count the same as one that
 * was watched.
 *
 * Every "how many have I seen" count reads through here. The Home quick stats
 * used to count only `watched`, which hid every in-progress show: a library with
 * 5 finished and 35 in-progress anime reported 5.
 */
export function isSeen({ status, prevStatus }: Pick<LibraryEntry, 'status' | 'prevStatus'>): boolean {
  const seen = status === 'watchlist' ? prevStatus : status
  return seen === 'watched' || seen === 'in_progress'
}

/** Mid-rewatch: started again and not yet finished a second time. */
export function isRewatching(entry: LibraryEntry | undefined): boolean {
  return entry?.rewatchStartedAt != null && entry.status === 'in_progress'
}

/**
 * Episodes of an entry carrying a watch marker.
 *
 * Counting `tvProgress` keys instead over-reports: the map is keyed by every
 * episode the entry holds any data for, and a key outlives its play - removing
 * the last play of an episode clears `watchedAt` but keeps the entry around for
 * its rating and note. Only a set `watchedAt` means watched, which is how the
 * Detail page and computeEntryStats have always read it.
 *
 * Specials are episodes too, so totals include them. Measure progress through a
 * show ("5 of 10") with `regularOnly`, as its episode count leaves them out.
 */
export function watchedEpisodeCount(entry: LibraryEntry | undefined, regularOnly = false): number {
  let n = 0
  for (const [key, p] of Object.entries(entry?.tvProgress ?? {})) {
    if (p.watchedAt && !(regularOnly && isSpecial(key))) n++
  }
  return n
}

/** Minutes left to watch for an entry, read from its denormalised stats (0 if untracked). */
export function entryTimeRemaining(entry: LibraryEntry): number {
  const s = entry.runtimeStats
  return s ? Math.max(0, s.total - s.watched) : 0
}

/** Episodes left to watch for an entry, read from its denormalised stats (0 if untracked / movie). */
export function entryEpisodesRemaining(entry: LibraryEntry): number {
  const s = entry.episodeStats
  return s ? Math.max(0, s.total - s.watched) : 0
}

/**
 * Most recent watch activity for an entry, as a ms timestamp (0 if never watched).
 * For a show this is the latest episode watch across tvProgress, so an in-progress
 * show reorders the moment a new episode is logged - `watchedDate` only tracks a
 * completed title, so it can't drive Continue Watching / In Progress ordering. Falls
 * back to `watchedDate` for movies and for shows with no episode progress yet.
 */
export function entryLastWatchedAt(entry: LibraryEntry): number {
  let latest = 0
  for (const p of Object.values(entry.tvProgress ?? {})) {
    if (!p.watchedAt) continue
    // Guard against a malformed/legacy date: a NaN from Math.max would poison the
    // running max and discard every valid episode timestamp.
    const t = new Date(p.watchedAt).getTime()
    if (Number.isFinite(t)) latest = Math.max(latest, t)
  }
  if (latest) return latest
  const wd = entry.watchedDate ? new Date(entry.watchedDate).getTime() : 0
  return Number.isFinite(wd) ? wd : 0
}

/**
 * Minutes for a single play, read synchronously by the stats and watch-log views.
 * For an episode it prefers the exact per-episode runtime (filled in on a Detail
 * visit) and falls back to the show's average episode runtime; for a movie it's the
 * movie runtime. 0 when nothing is known yet (fills in as titles are opened/updated).
 */
export function playMinutes(entry: LibraryEntry | undefined, episodeKey?: string): number {
  if (!entry) return 0
  if (episodeKey) return entry.tvProgress?.[episodeKey]?.runtime ?? entry.runtime ?? 0
  return entry.runtime ?? 0
}

/**
 * An entry's totals from what an import has at hand: fetching every season of every
 * show would take a bulk import many minutes. A total the entry already has is kept;
 * otherwise it is estimated as episodes x average runtime, until the next change to
 * the entry makes it exact (computeEntryStats). Empty when there is too little to go on.
 */
export function estimateEntryStats(
  entry: LibraryEntry,
  episodeCount: number,
): Pick<LibraryEntry, 'runtimeStats' | 'episodeStats'> {
  const runtime = entry.runtime ?? 0
  if (entry.mediaType === 'movie') {
    return runtime <= 0 ? {} : {
      runtimeStats: { total: runtime, watched: entry.status === 'watched' ? runtime : 0 },
      episodeStats: { total: 0, watched: 0 },
    }
  }
  const episodes = entry.episodeStats?.total || episodeCount
  const total = entry.runtimeStats?.total || episodes * runtime
  if (episodes <= 0 || total <= 0) return {}
  const minutes = Object.entries(entry.tvProgress ?? {})
    .reduce((sum, [key, p]) => p.watchedAt && !isSpecial(key) ? sum + (p.runtime ?? runtime) : sum, 0)
  // Watched must never exceed the total, even when TMDb has since dropped episodes.
  return {
    runtimeStats: { total, watched: Math.min(total, minutes) },
    episodeStats: { total: episodes, watched: Math.min(episodes, watchedEpisodeCount(entry, true)) },
  }
}

/**
 * Sum the denormalised runtime totals across a set of library entries - the cheap,
 * synchronous read path for the library stats bar (no TMDb, no effect, no async).
 * Entries without runtimeStats yet (never touched since the feature shipped) still
 * count toward the type tallies but contribute no runtime, so the totals simply
 * fill in as titles are watched/updated.
 */
export function aggregateEntryStats(entries: LibraryEntry[]): MediaStats {
  let movieCount = 0, showCount = 0, total = 0, watched = 0
  for (const e of entries) {
    if (e.mediaType === 'movie') movieCount++
    else showCount++
    if (e.runtimeStats) {
      total += e.runtimeStats.total
      watched += e.runtimeStats.watched
    }
  }
  return {
    movieCount,
    showCount,
    episodeCount: 0,
    totalRuntime: total,
    watchedRuntime: watched,
    remainingRuntime: Math.max(0, total - watched),
    runtimeResolved: true,
  }
}
