import type {
  AppSettings, CollectionEntry, CustomList, EpisodeProgress, LibraryEntry, TMDbEpisode, TMDbSeason, WatchHistoryEntry, WatchStatus,
} from '../types'
import { mediaIdsOf } from './collection'
import type { ParsedCollectionItem, ParsedList, RawImportItem } from './importHelpers'
import { buildLibEntry, type MediaTarget } from './mediaActions'
import { averageRuntime, estimateEntryStats, isRewatching, watchedEpisodeCount } from './mediaStats'
import { latestEpisodePlays, latestPlayDate, playsOf } from './plays'
import { getMovie, getSeason, getTV, isAnime, searchMoviesWithYear } from './tmdb'
import { convertRating, dayFloor, dayKey, entryOf, episodeLabel, localDT, parseDateMs, parseImportDate, releaseYear, uid } from './utils'

type Library = Record<string, LibraryEntry>

// ─── Looking titles up ────────────────────────────────────────────────────────

/** A title from an export once it is found: what the export says about it, and its details. */
export interface FoundItem {
  item: RawImportItem
  target: MediaTarget
  episodeCount: number | null
  seasons: TMDbSeason[]          // those with imported episodes, for their names and runtimes
}

export type FindMovie = (title: string, year: number | null) => Promise<number | null>

/** Finds a movie's TMDb id for exports that only name it: from the library first, then by search. */
export function movieFinder(library: Library): FindMovie {
  const known = new Map<string, number>()
  const keyOf = (title: string, year: number | null): string => `${title.trim().toLowerCase()}|${year ?? ''}`
  for (const e of Object.values(library)) {
    if (e.mediaType === 'movie') known.set(keyOf(e.title, e.releaseYear), e.tmdbId)
  }
  return async (title, year) => {
    const key = keyOf(title, year)
    const id = known.get(key)
    if (id) return id
    const { results } = await searchMoviesWithYear(title, year ?? undefined)
    const sameYear = results.filter((r) => !year || r.release_date?.startsWith(String(year)))
    const match = sameYear.find((r) => r.title?.toLowerCase() === title.trim().toLowerCase()) ?? sameYear[0] ?? results[0]
    if (!match) return null
    known.set(key, match.id)
    return match.id
  }
}

/**
 * Find an exported title on TMDb, or null when it isn't there. A title the library
 * already has the details of is taken from there.
 */
export async function lookUpItem(item: RawImportItem, library: Library, findMovie: FindMovie): Promise<FoundItem | null> {
  const tmdbId = item.tmdbId ?? await findMovie(item.title, item.year)
  if (!tmdbId) return null
  const hasDetails = (e: LibraryEntry | undefined): e is LibraryEntry => e?.releaseYear != null && e.genreIds != null

  if (item.mediaType === 'movie') {
    const existing = library[`movie:${tmdbId}`]
    if (hasDetails(existing)) return { item, target: existing, episodeCount: null, seasons: [] }
    const m = await getMovie(tmdbId)
    const target: MediaTarget = {
      mediaType: 'movie', tmdbId, title: m.title, posterPath: m.poster_path, backdropPath: m.backdrop_path,
      releaseYear: releaseYear(m.release_date) ?? item.year, genreIds: m.genres.map((g) => g.id), runtime: m.runtime,
    }
    return { item, target, episodeCount: null, seasons: [] }
  }

  // Exports don't tell anime from other shows, so it can be here as either.
  const existing = entryOf(library, 'tv', tmdbId)
  const wanted = new Set(Object.keys(item.episodes).map((key) => Number(key.split(':')[0])))
  let target: MediaTarget
  let episodeCount: number | null = null
  if (hasDetails(existing) && existing.runtime) {
    target = existing
  } else {
    const tv = await getTV(tmdbId)
    const genreIds = tv.genres.map((g) => g.id)
    episodeCount = tv.number_of_episodes
    target = {
      mediaType: existing?.mediaType ?? (isAnime({ genre_ids: genreIds, origin_country: tv.origin_country }) ? 'anime' : 'tv'),
      tmdbId, title: tv.name, posterPath: tv.poster_path, backdropPath: tv.backdrop_path,
      releaseYear: releaseYear(tv.first_air_date) ?? item.year, genreIds,
      runtime: tv.episode_run_time?.find((r) => r > 0),
    }
    // TMDb often has no episode length for a show, and then every episode would count
    // as 0 minutes. Any one of its seasons gives an average.
    if (!target.runtime && ![...wanted].some((n) => n > 0)) {
      const season = tv.seasons?.find((s) => s.season_number > 0 && s.episode_count > 0)
      if (season) wanted.add(season.season_number)
    }
  }
  const seasons = (await Promise.all([...wanted].map((n) => getSeason(tmdbId, n).catch(() => null)))).filter((s) => s !== null)
  return { item, target: { ...target, runtime: target.runtime ?? averageRuntime(seasons) }, episodeCount, seasons }
}

// ─── Merging ──────────────────────────────────────────────────────────────────

/**
 * The plays an export has of a title that aren't here yet. Exports round times or
 * leave them out, so plays are matched by day: as many as the title (or episode)
 * already has on a day are taken to be the same ones. Importing a file twice
 * therefore adds nothing.
 */
function missingPlays(
  mediaId: string,
  item: RawImportItem,
  here: readonly WatchHistoryEntry[],
  episodes: Map<string, TMDbEpisode>,
): WatchHistoryEntry[] {
  const dayOf = (at: number, episodeKey?: string): string => `${episodeKey ?? ''}|${dayFloor(at)}`
  const days = new Map<string, { matched: number; latest: number }>()
  for (const h of here) {
    const key = dayOf(h.watchedAt, h.episodeKey)
    const day = days.get(key)
    days.set(key, { matched: (day?.matched ?? 0) + 1, latest: Math.max(day?.latest ?? h.watchedAt, h.watchedAt) })
  }

  const all = [...here]
  const add = (
    play: { watchedAt: string | null; tags?: string[]; isRewatch?: boolean },
    note: string,
    episodeKey?: string,
  ): void => {
    const at = parseImportDate(play.watchedAt)
    if (isNaN(at)) return
    const key = dayOf(at, episodeKey)
    const day = days.get(key) ?? { matched: 0, latest: -Infinity }
    days.set(key, day)
    if (day.matched > 0) { day.matched--; return }
    // Plays with only a date would all share one moment; keep them apart and in order.
    day.latest = Math.max(at, day.latest + 1)
    const name = episodeKey && episodes.get(episodeKey)?.name
    all.push({
      id: `hist:${uid()}`,
      mediaId,
      watchedAt: day.latest,
      watchedAtDT: localDT(new Date(day.latest)),
      note,
      tags: play.tags?.length ? play.tags : undefined,
      episodeKey,
      episodeTitle: episodeKey && (name ? `${episodeLabel(episodeKey)}: ${name}` : episodeLabel(episodeKey)),
      isRewatch: play.isRewatch || all.some((h) => h.episodeKey === episodeKey && h.watchedAt < at),
    })
  }

  // A note on the title or episode as a whole goes with its last play, unless the
  // export already says which play it is about.
  const titleNote = item.plays.some((p) => p.review) ? '' : item.review
  item.plays.forEach((p, i) => add(p, p.review || (i === item.plays.length - 1 ? titleNote : '')))
  for (const [key, ep] of Object.entries(item.episodes)) {
    ep.plays.forEach((p, i) => add(p, i === ep.plays.length - 1 ? ep.note : '', key))
  }
  return all.slice(here.length)
}

/**
 * An export says how far a title was watched, but doesn't undo what was decided here:
 * a finished or dropped title stays so, a rewatch goes on, and being on an exported
 * watchlist never takes progress away.
 */
function mergedStatus(existing: LibraryEntry | undefined, imported: WatchStatus): WatchStatus {
  if (!existing) return imported
  const keep = existing.status === 'watched' || existing.status === 'dropped' || imported === 'watchlist' || isRewatching(existing)
  return keep ? existing.status : imported
}

export interface ImportOutcome {
  entries: LibraryEntry[]
  plays: WatchHistoryEntry[]
  lists: CustomList[]
  collection: CollectionEntry[]
  added: number                 // titles that are new to the library
  merged: number                // titles already here that gained plays
  unchanged: number
  newLists: number
}

/** Work out what an import changes. Whatever is here already wins; the import fills the gaps. */
export function mergeImport(
  found: FoundItem[],
  lists: ParsedList[],
  collectionItems: ParsedCollectionItem[],
  current: {
    library: Library
    watchHistory: WatchHistoryEntry[]
    lists: CustomList[]
    collection: CollectionEntry[]
    settings: Pick<AppSettings, 'ratingSystem'>
  },
): ImportOutcome {
  const library = { ...current.library }
  const changed = new Map<string, LibraryEntry>()
  const playsById = new Map<string, WatchHistoryEntry[]>()
  const newPlays: WatchHistoryEntry[] = []
  // Every export rates out of 10.
  const toScale = (r: number | null): number | null => r == null ? null : convertRating(r, '10star', current.settings.ratingSystem)

  for (const { item, target, episodeCount, seasons } of found) {
    const id = `${target.mediaType}:${target.tmdbId}`
    const existing = library[id]
    const episodes = new Map(seasons.flatMap((s) => s.episodes).map((e) => [`${e.season_number}:${e.episode_number}`, e]))

    const here = playsById.get(id) ?? playsOf(current.watchHistory, id)
    const added = item.status === 'watchlist' ? [] : missingPlays(id, item, here, episodes)
    const plays = [...here, ...added]
    playsById.set(id, plays)
    newPlays.push(...added)

    const watchedDate = latestPlayDate(plays, id) ?? existing?.watchedDate ?? null
    const firstPlay = plays.length > 0 ? Math.min(...plays.map((h) => h.watchedAt)) : null
    const addedDate = existing?.addedDate ?? firstPlay ?? item.listedAt ?? Date.now()
    // Exports don't say when a rating was given. The last watch is the closest guess.
    const ratedAt = parseDateMs(watchedDate) ?? addedDate

    // Plays from before a rewatch began don't mark an episode as watched again.
    const latest = latestEpisodePlays(plays, id, existing?.rewatchStartedAt)
    const progress: Record<string, EpisodeProgress> = { ...existing?.tvProgress }
    for (const [key, ep] of Object.entries(item.episodes)) {
      const old = progress[key]
      const watchedAt = latest.get(key) ?? old?.watchedAt ?? null
      const rating = old?.rating ?? toScale(ep.rating)
      progress[key] = {
        ...old,
        watchedAt,
        rating,
        ratedAt: rating == null ? null : old?.ratedAt ?? parseDateMs(watchedAt) ?? ratedAt,
        note: old?.note || ep.note,
      }
    }
    for (const [key, { runtime }] of episodes) {
      if (runtime && progress[key]?.watchedAt) progress[key] = { ...progress[key], runtime }
    }

    const seasonRatings = { ...existing?.seasonRatings }
    const seasonRatedAt = { ...existing?.seasonRatedAt }
    for (const [key, rating] of Object.entries(item.seasonRatings)) {
      const season = Number(key)
      if (seasonRatings[season] != null) continue
      seasonRatings[season] = toScale(rating)
      seasonRatedAt[season] ??= ratedAt
    }

    const status = mergedStatus(existing, item.status)
    const userRating = existing?.userRating ?? toScale(item.userRating)
    const entry: LibraryEntry = {
      ...buildLibEntry(
        target.tmdbId, target.mediaType, target.title || item.title, target.posterPath ?? null, target.backdropPath,
        target.releaseYear ?? null, status, target.genreIds, target.runtime,
      ),
      ...Object.fromEntries(Object.entries(existing ?? {}).filter(([, value]) => value != null && value !== '')),
      status,
      prevStatus: status === 'watchlist' ? existing?.prevStatus : undefined,
      watchedDate,
      addedDate,
      userRating,
      userRatingAt: userRating == null ? null : existing?.userRatingAt ?? ratedAt,
      review: existing?.review || item.review,
      tvProgress: Object.keys(progress).length > 0 ? progress : null,
      seasonRatings,
      seasonRatedAt,
    }
    const total = episodeCount ?? existing?.episodeStats?.total ?? item.airedEpisodes ?? 0
    if (entry.status === 'in_progress' && total > 0 && watchedEpisodeCount(entry, true) >= total) entry.status = 'watched'
    Object.assign(entry, estimateEntryStats(entry, total))
    library[id] = entry
    changed.set(id, entry)
  }

  const libraryId = (mediaType: 'movie' | 'tv', tmdbId: number): string =>
    entryOf(library, mediaType, tmdbId)?.id ?? `${mediaType}:${tmdbId}`

  // An imported list joins the manual list of the same name. A smart list only ever
  // holds what its rules say, so there the import makes a list of its own.
  const byName = new Map(current.lists.filter((l) => !l.rules?.enabled).map((l) => [l.name.trim().toLowerCase(), l]))
  const changedLists = new Map<string, CustomList>()
  let newLists = 0
  for (const { name, description, createdAt, items } of lists) {
    const nameKey = name.trim().toLowerCase()
    const existing = byName.get(nameKey)
    const itemIds = new Set(existing?.itemIds)
    const itemMeta = { ...existing?.itemMeta }
    for (const { mediaType, tmdbId, title, year, addedAt } of items) {
      if (tmdbId == null) continue
      const id = libraryId(mediaType, tmdbId)
      itemIds.add(id)
      // A list can hold a title that isn't in the library; it then keeps its own details.
      if (!library[id]) itemMeta[id] ??= { mediaType, tmdbId, title, posterPath: null, releaseYear: year, addedAt: addedAt ?? undefined }
    }
    if (itemIds.size === 0) continue
    if (!existing) newLists++
    const list: CustomList = {
      id: `list:${uid()}`,
      name,
      createdAt: parseDateMs(createdAt) ?? Date.now(),
      ...existing,
      description: existing?.description || description,
      itemIds: [...itemIds],
      itemMeta,
    }
    byName.set(nameKey, list)
    changedLists.set(list.id, list)
  }

  // Items added by hand, or by an import before they were linked, are known by title only.
  const owned = new Set(current.collection.flatMap((c) => c.mediaId ? mediaIdsOf(c) : [`${c.mediaType}|${c.title}`]))
  const collection: CollectionEntry[] = []
  for (const { mediaType, tmdbId, title, format, purchasedDate, notes } of collectionItems) {
    const mediaId = libraryId(mediaType, tmdbId)
    if (owned.has(mediaId) || owned.has(`${mediaType}|${title}`)) continue
    owned.add(mediaId)
    const entry = library[mediaId] as LibraryEntry | undefined
    const purchasedAt = parseDateMs(purchasedDate)
    collection.push({
      id: `col:${uid()}`,
      mediaId,
      title: entry?.title ?? title,
      posterPath: entry?.posterPath ?? null,
      mediaType: entry?.mediaType ?? mediaType,
      format,
      purchasedDate: purchasedAt == null ? null : dayKey(purchasedAt),
      addedDate: purchasedAt ?? Date.now(),
      notes,
    })
  }

  const withNewPlays = new Set(newPlays.map((h) => h.mediaId))
  const already = [...changed.keys()].filter((id) => current.library[id])
  const merged = already.filter((id) => withNewPlays.has(id)).length
  return {
    entries: [...changed.values()],
    plays: newPlays,
    lists: [...changedLists.values()],
    collection,
    added: changed.size - already.length,
    merged,
    unchanged: already.length - merged,
    newLists,
  }
}
