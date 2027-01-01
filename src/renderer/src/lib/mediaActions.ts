import type {
  AppSettings, CustomList, EpisodeProgress, LibraryEntry,
  MediaType, TMDbSeason, WatchHistoryEntry, WatchStatus,
} from '../types'
import type { AppStore } from './store'
import { getMovieBasic, getRegularSeasons, getTV, getTVBasic } from './tmdb'
import { isEpisodeRewatch, latestEpisodePlays, latestPlayDate, playsOf } from './plays'
import { entryLastWatchedAt, watchedEpisodeCount } from './mediaStats'
import { dayKey, localDT, mapLimit, releaseYear, uid } from './utils'

// A reference to a piece of media, plus enough metadata to mint a fresh library
// entry when one doesn't exist yet. Callers pass whatever they have on hand (a
// detail page has full TMDb data; a search card has the search result; a library
// entry is a target as it is) so that no action ever creates a metadata-poor entry.
export interface MediaTarget {
  mediaType: MediaType
  tmdbId: number
  title?: string
  posterPath?: string | null
  backdropPath?: string | null
  releaseYear?: number | null
  genreIds?: number[]
  runtime?: number | null
}

// One episode in a show's catalogue, used to decide completion / caught-up state.
export interface CatalogEpisode {
  key: string                 // "s:e"
  airDate: string | null
}

const idOf = (t: MediaTarget): string => `${t.mediaType}:${t.tmdbId}`

/** Build a fresh library entry from TMDb-derived data. Shared by the store and the actions. */
export function buildLibEntry(
  tmdbId: number,
  mediaType: MediaType,
  title: string,
  posterPath: string | null,
  backdropPath: string | null | undefined,
  releaseYear: number | null,
  status: LibraryEntry['status'],
  genreIds?: number[],
  runtime?: number | null,
): LibraryEntry {
  return {
    id: `${mediaType}:${tmdbId}`,
    mediaType,
    tmdbId,
    title,
    posterPath,
    backdropPath: backdropPath ?? null,
    releaseYear,
    status,
    userRating: null,
    review: '',
    watchedDate: status === 'watched' ? localDT() : null,
    addedDate: Date.now(),
    genreIds,
    tvProgress: null,
    seasonRatings: {},
    runtime: runtime ?? null,
  }
}

export function catalogFromSeasons(seasons: TMDbSeason[]): CatalogEpisode[] {
  return seasons.flatMap((s) => s.episodes.map((e) => ({
    key: `${e.season_number}:${e.episode_number}`, airDate: e.air_date,
  })))
}

/** The episodes that have aired by today. If TMDb has no dates for a show at all, that is every episode. */
export function airedEpisodes(catalog: CatalogEpisode[]): CatalogEpisode[] {
  const today = dayKey()
  return catalog.some((e) => e.airDate)
    ? catalog.filter((e) => e.airDate && e.airDate <= today)
    : catalog
}

/**
 * Anything the user wrote, rated or put in a list, beyond having watched it. A
 * title without any can leave the library once its plays are gone. Being in a list
 * itself doesn't count: a list keeps a title that isn't in the library. An episode
 * in a list does, as it is shown from its show's entry.
 */
export function hasUserData(entry: LibraryEntry, lists: CustomList[]): boolean {
  return entry.userRating != null || !!entry.review
    || Object.values(entry.seasonRatings ?? {}).some((r) => r != null)
    || Object.values(entry.tvProgress ?? {}).some((p) => p.rating != null || !!p.note)
    || lists.some((l) => !l.rules?.enabled && l.itemIds.some((id) => id.startsWith(`${entry.id}::`)))
}

/** A show's progress with each watched marker set from its plays since `since`, keeping ratings and notes. */
function progressFromPlays(
  entry: LibraryEntry,
  history: WatchHistoryEntry[],
  since?: number,
): Record<string, EpisodeProgress> {
  const latest = latestEpisodePlays(history, entry.id, since)
  const progress: Record<string, EpisodeProgress> = {}
  for (const key of new Set([...Object.keys(entry.tvProgress ?? {}), ...latest.keys()])) {
    progress[key] = { rating: null, note: '', ...entry.tvProgress?.[key], watchedAt: latest.get(key) ?? null }
  }
  return progress
}

/**
 * Decide a show's status after its episode progress changes - the single
 * authority for the "did watching this episode complete (or catch up) the show?"
 * question that previously lived only in Detail's episode-save handler.
 *
 * - All episodes watched, or (when enabled) all *aired* episodes watched -> watched.
 * - Otherwise a watchlist item becomes in_progress only if autoRemoveWatchlist is on.
 * - An already-watched show stays watched; anything else becomes in_progress.
 *
 * An empty `episodeCatalog` (e.g. a failed fetch) simply means "not complete",
 * so we fall through to the status rules rather than fabricating a completion.
 */
export function deriveShowStatus(args: {
  existingStatus: WatchStatus
  progress: Record<string, EpisodeProgress>
  episodeCatalog: CatalogEpisode[]
  settings: AppSettings
}): WatchStatus {
  const { existingStatus, progress, episodeCatalog, settings } = args
  const needed = settings.markCaughtUpAsWatched ? airedEpisodes(episodeCatalog) : episodeCatalog
  if (needed.length > 0 && needed.every((e) => progress[e.key]?.watchedAt)) return 'watched'
  if (existingStatus === 'watchlist') return settings.autoRemoveWatchlist ? 'in_progress' : 'watchlist'
  if (existingStatus === 'watched') return 'watched'
  return 'in_progress'
}

/**
 * Single source of truth for every user action on a piece of media: watchlist,
 * watched, dropped, episode logging, ratings, reviews and list membership.
 *
 * Constructed once by the store with its `get`. It owns the *flows* and *status
 * derivation*; it persists by calling the store's own low-level actions
 * (setLibraryEntry / addHistory / bulkRemoveHistory / setList), which already
 * centralise prevStatus stamping, keeping dates and markers in step with the plays,
 * auto-list recompute and post-removal status sync. Components never re-implement
 * any of this - they call the matching store action, which delegates here.
 */
export class MediaActions {
  constructor(private get: () => AppStore) {}

  // ── helpers ──────────────────────────────────────────────────────────────────

  /** Existing library entry, or a freshly built one (not yet persisted) from the target hints. */
  private ensureEntry(target: MediaTarget, fallbackStatus: WatchStatus): LibraryEntry {
    const existing = this.get().library[idOf(target)]
    if (existing) return existing
    return buildLibEntry(
      target.tmdbId, target.mediaType, target.title ?? '',
      target.posterPath ?? null, target.backdropPath ?? null,
      target.releaseYear ?? null, fallbackStatus, target.genreIds, target.runtime,
    )
  }

  /** Every known episode of a show, or none when TMDb can't be reached. */
  private async episodeCatalogFor(tmdbId: number): Promise<CatalogEpisode[]> {
    try {
      return catalogFromSeasons(await getRegularSeasons(await getTV(tmdbId)))
    } catch {
      return []
    }
  }

  /**
   * Move a show to 'watched' once its episode list says it is complete or caught
   * up. The list has to be fetched, so this runs after the change it follows is
   * saved, and reads the entry only once the list is here: anything logged in the
   * meantime counts, and is never overwritten.
   */
  private async settle(target: MediaTarget): Promise<void> {
    const unsettled = (): LibraryEntry | undefined => {
      const e = this.get().library[idOf(target)]
      return e && e.mediaType !== 'movie' && (e.status === 'in_progress' || e.status === 'watchlist') ? e : undefined
    }
    if (!unsettled()) return
    const episodeCatalog = await this.episodeCatalogFor(target.tmdbId)
    const entry = unsettled()
    if (!entry) return
    const { settings, watchHistory } = this.get()
    const status = deriveShowStatus({
      existingStatus: entry.status, progress: entry.tvProgress ?? {}, episodeCatalog, settings,
    })
    if (status !== 'watched') return
    const watchedDate = latestPlayDate(watchHistory, entry.id) ?? entry.watchedDate
    await this.get().setLibraryEntry({ ...entry, status, watchedDate })
  }

  // ── status / watchlist / drop ────────────────────────────────────────────────

  async setStatus(target: MediaTarget, status: WatchStatus): Promise<void> {
    const base = this.ensureEntry(target, status)
    const watchedDate = status === 'watched' ? (base.watchedDate ?? localDT()) : base.watchedDate
    await this.get().setLibraryEntry({ ...base, status, watchedDate })
  }

  async toggleWatchlist(target: MediaTarget): Promise<'added' | 'removed'> {
    const entry = this.get().library[idOf(target)]
    if (entry?.status === 'watchlist') {
      await this.get().removeFromWatchlist(entry.id)
      return 'removed'
    }
    const base = this.ensureEntry(target, 'watchlist')
    await this.get().setLibraryEntry({ ...base, status: 'watchlist' })
    return 'added'
  }

  async drop(target: MediaTarget): Promise<void> {
    const entry = this.get().library[idOf(target)]
    if (!entry) return
    await this.get().setLibraryEntry({ ...entry, status: 'dropped' })
  }

  /**
   * Undo a drop: restore the status the entry's data implies (it was kept intact -
   * a drop is just a status label). A show with watched-episode progress, or one
   * dropped just after a rewatch began, returns to in_progress; a title with plays
   * but no progress to watched; anything else to the watchlist. We don't fabricate a
   * 'watched' completion for a show from progress alone (that needs the TMDb
   * catalogue), matching removeFromWatchlist. No-op unless currently dropped.
   */
  async undrop(target: MediaTarget): Promise<void> {
    const { library, watchHistory } = this.get()
    const entry = library[idOf(target)]
    if (entry?.status !== 'dropped') return
    let status: WatchStatus
    if (watchedEpisodeCount(entry) > 0 || entry.rewatchStartedAt != null) status = 'in_progress'
    else if (playsOf(watchHistory, entry.id).length > 0) status = 'watched'
    else status = 'watchlist'
    const watchedDate = status === 'watched'
      ? (entry.watchedDate ?? latestPlayDate(watchHistory, entry.id))
      : entry.watchedDate
    await this.get().setLibraryEntry({ ...entry, status, watchedDate })
  }

  // ── movies ───────────────────────────────────────────────────────────────────

  /**
   * Reconcile a movie's status after a play is logged (the LogEntryModal already
   * stored the history entry). Logging a play marks the movie watched; leaving the
   * watchlist honours the autoRemoveWatchlist setting. Never downgrades a status.
   */
  async reconcileMovieLog(target: MediaTarget, histEntry: WatchHistoryEntry): Promise<void> {
    const { library, settings, watchHistory } = this.get()
    const entry = library[idOf(target)] ?? this.ensureEntry(target, 'in_progress')
    if (entry.status === 'watched') return
    if (entry.status === 'watchlist' && !settings.autoRemoveWatchlist) return
    const watchedDate = latestPlayDate(watchHistory, entry.id) ?? histEntry.watchedAtDT
    await this.get().setLibraryEntry({ ...entry, status: 'watched', watchedDate })
  }

  // ── episodes ─────────────────────────────────────────────────────────────────

  /**
   * Apply an episode watch (the modal already added the play): set the episode's
   * watched marker in tvProgress and recompute the show's status. Pass
   * `episodeCatalog` when the caller already has the season data (Detail);
   * otherwise the watch is saved at once and completion is checked right after, so
   * logging never waits on TMDb (e.g. from the Continue Watching card).
   */
  async logEpisode(target: MediaTarget, histEntry: WatchHistoryEntry, episodeCatalog?: CatalogEpisode[]): Promise<void> {
    const key = histEntry.episodeKey
    if (!key) return
    const { settings, watchHistory } = this.get()
    const base = this.ensureEntry(target, 'in_progress')
    const prev = base.tvProgress?.[key]
    const progress: Record<string, EpisodeProgress> = {
      ...base.tvProgress,
      [key]: {
        ...prev,   // keep a stored per-episode runtime (and any future fields)
        // The play just logged can be older than one already there.
        watchedAt: latestEpisodePlays(watchHistory, base.id, base.rewatchStartedAt).get(key) ?? histEntry.watchedAtDT,
        rating: prev?.rating ?? null,
        note: histEntry.note || prev?.note || '',
      },
    }
    const status = deriveShowStatus({
      existingStatus: base.status, progress, episodeCatalog: episodeCatalog ?? [], settings,
    })
    // When the show is (or stays) watched, pin watchedDate to the most recent play.
    const watchedDate = status === 'watched'
      ? (latestPlayDate(watchHistory, base.id) ?? base.watchedDate)
      : base.watchedDate
    await this.get().setLibraryEntry({ ...base, status, watchedDate, tvProgress: progress })
    if (!episodeCatalog) void this.settle(target)
  }

  /**
   * View-time reconciliation of the "caught up" state. Being caught up is
   * inherently time-dependent - a show with every aired episode watched is
   * caught up today but stops being so the moment a new episode airs - so it
   * can't be settled once at episode-log time. The Continue Watching card calls
   * this when it resolves a next-up episode that hasn't aired yet: with
   * markCaughtUpAsWatched on, a show whose every aired episode is watched flips
   * to 'watched' (and so drops out of Continue Watching / In Progress); with the
   * setting off it's a no-op.
   */
  async reconcileCaughtUp(target: MediaTarget): Promise<void> {
    const { library, settings } = this.get()
    if (!settings.markCaughtUpAsWatched || library[idOf(target)]?.status !== 'in_progress') return
    await this.settle(target)
  }

  /**
   * The inverse of reconcileCaughtUp: revive a 'watched' show to 'in_progress'
   * once an episode it hasn't watched has aired. A show flipped to watched while
   * caught up (or finished normally) would otherwise stay buried in Watched when
   * a new episode airs, never resurfacing in Continue Watching - this scan, run
   * best-effort on launch, brings it back. Gated on markCaughtUpAsWatched so it
   * only applies to users who opted into the caught-up-as-watched model.
   *
   * Only episodes newer than the user's last watch count: one they skipped years
   * ago (common in imported shows) is no reason to call a finished show unfinished.
   *
   * Cost is kept down with a cheap per-show pre-filter: getTV's season summaries
   * give a catalogue episode count without fetching any season, and a show whose
   * catalogue isn't larger than the user's watched count can't have a new aired
   * episode, so its per-season fetch is skipped entirely.
   */
  async reconcileAiredSinceWatched(): Promise<void> {
    const { library, settings } = this.get()
    if (!settings.markCaughtUpAsWatched || !settings.apiKey) return
    const candidates = Object.values(library).filter(
      (e) => e.status === 'watched' && e.mediaType !== 'movie' && watchedEpisodeCount(e, true) > 0,
    )
    await mapLimit(candidates, 4, async ({ id, tmdbId }) => {
      try {
        const tv = await getTV(tmdbId)
        const total = (tv.seasons ?? []).reduce((n, s) => n + (s.season_number > 0 ? s.episode_count : 0), 0)
        if (total <= watchedEpisodeCount(this.get().library[id], true)) return
        const catalog = catalogFromSeasons(await getRegularSeasons(tv))
        // Read the entry only now: a write may have landed (or removed it) while we fetched.
        const entry = this.get().library[id]
        if (entry?.status !== 'watched') return
        // A week's margin, because our copy of the episode list can be that old:
        // an episode it was missing aired before the watch that seemed to finish it.
        const since = dayKey(entryLastWatchedAt(entry) - 7 * 24 * 60 * 60 * 1000)
        const hasNew = airedEpisodes(catalog).some(
          (ep) => ep.airDate && ep.airDate >= since && !entry.tvProgress?.[ep.key]?.watchedAt,
        )
        // Clear any rewatch boundary: a watched show only carries one from a
        // *completed* rewatch, and this starts a normal run, not another rewatch.
        if (hasNew) await this.get().setLibraryEntry({ ...entry, status: 'in_progress', rewatchStartedAt: undefined })
      } catch { /* best-effort: a failed fetch just leaves the show watched */ }
    })
  }

  /** Log another play of an already-watched episode at the current time (always a rewatch). */
  async replayEpisode(target: MediaTarget, epKey: string, epTitle: string): Promise<void> {
    const now = new Date()
    await this.get().addHistory({
      id: `hist:${uid()}`,
      mediaId: idOf(target),
      watchedAt: now.getTime(),
      watchedAtDT: localDT(now),
      note: '',
      episodeKey: epKey,
      episodeTitle: epTitle,
      isRewatch: true,
    })
  }

  /** Remove every play of an episode; the store's removal sync updates tvProgress + status. */
  async removeEpisodePlays(target: MediaTarget, epKey: string): Promise<void> {
    const plays = playsOf(this.get().watchHistory, `${idOf(target)}::${epKey}`)
    await this.get().bulkRemoveHistory(plays.map((h) => h.id))
  }

  /**
   * Log every episode that has aired as watched right now, or only those without a
   * watched marker, and return how many that was. Detail passes its already loaded seasons; other callers omit them and
   * they are fetched. Single implementation behind both the detail page and the
   * library card.
   */
  async logAllEpisodes(target: MediaTarget, seasons?: TMDbSeason[], unwatchedOnly = false): Promise<number> {
    const all = seasons ?? await getRegularSeasons(await getTV(target.tmdbId))
    const catalog = catalogFromSeasons(all)
    const watched = this.get().library[idOf(target)]?.tvProgress
    const toLog = new Set(airedEpisodes(catalog).map((e) => e.key).filter((key) => !unwatchedOnly || !watched?.[key]?.watchedAt))
    if (toLog.size === 0) return 0

    const { settings, watchHistory } = this.get()
    const base = this.ensureEntry(target, 'in_progress')
    const now = new Date()
    const watchedAtDT = localDT(now)
    const progress: Record<string, EpisodeProgress> = { ...base.tvProgress }
    const plays: WatchHistoryEntry[] = []
    for (const ep of all.flatMap((s) => s.episodes)) {
      const key = `${ep.season_number}:${ep.episode_number}`
      if (!toLog.has(key)) continue
      plays.push({
        id: `hist:${uid()}`,
        mediaId: base.id,
        watchedAt: now.getTime(),
        watchedAtDT,
        note: '',
        episodeKey: key,
        episodeTitle: `S${ep.season_number}E${ep.episode_number}: ${ep.name}`,
        isRewatch: isEpisodeRewatch(watchHistory, base.id, key, base.tvProgress) || undefined,
      })
      progress[key] = { ...(progress[key] ?? { rating: null, note: '' }), watchedAt: watchedAtDT }
    }
    const status = deriveShowStatus({ existingStatus: base.status, progress, episodeCatalog: catalog, settings })
    await this.get().setLibraryEntry({
      ...base, status, tvProgress: progress, watchedDate: status === 'watched' ? watchedAtDT : base.watchedDate,
    })
    await this.get().addHistory(plays)
    return plays.length
  }

  /**
   * Start rewatching a show from `startedAt` (now by default): episodes played since
   * then count as already rewatched, every other watched marker is cleared, and the
   * show returns to Up Next. Episode and season ratings, per-episode notes, the
   * overall rating/review and the entire watch history are kept - a rewatch builds
   * on the record rather than erasing it. No-op for movies (no episode progress -
   * rewatching a movie is just logging another play).
   */
  async startRewatch(target: MediaTarget, startedAt = Date.now()): Promise<void> {
    const { library, watchHistory } = this.get()
    const entry = library[idOf(target)]
    if (!entry || entry.mediaType === 'movie') return
    // The boundary keeps the prior run's plays (kept in history for all-time totals)
    // out of current progress - removing a freshly logged rewatch play then can't
    // fall back onto an older, pre-rewatch play. A future one would ignore new plays.
    const rewatchStartedAt = Math.min(startedAt, Date.now())
    const tvProgress = progressFromPlays(entry, watchHistory, rewatchStartedAt)
    await this.get().setLibraryEntry({ ...entry, status: 'in_progress', tvProgress, rewatchStartedAt })
    // A rewatch that began in the past may be finished already.
    if (Object.values(tvProgress).some((p) => p.watchedAt)) await this.settle(target)
  }

  /**
   * Undo an in-progress rewatch: clear the rewatch boundary and restore every
   * episode's watched marker from its most recent play of any run. Status is
   * re-derived, so a show whose episodes are all watched lands back on 'watched' and
   * one that was only partly watched stays in_progress. Ratings, notes and the watch
   * history are untouched. No-op for an entry that isn't mid-rewatch.
   */
  async undoRewatch(target: MediaTarget): Promise<void> {
    const episodeCatalog = await this.episodeCatalogFor(target.tmdbId)
    const { library, settings, watchHistory } = this.get()
    const entry = library[idOf(target)]
    if (entry?.rewatchStartedAt == null) return
    const tvProgress = progressFromPlays(entry, watchHistory)
    const status = deriveShowStatus({
      existingStatus: entry.status, progress: tvProgress, episodeCatalog, settings,
    })
    const watchedDate = status === 'watched'
      ? (latestPlayDate(watchHistory, entry.id) ?? entry.watchedDate)
      : entry.watchedDate
    await this.get().setLibraryEntry({ ...entry, status, watchedDate, tvProgress, rewatchStartedAt: undefined })
  }

  /**
   * Create the library entries missing for titles that only have plays, so the log
   * never shows a raw "movie:550". Best-effort: a title TMDb can't return now is
   * tried again on the next start.
   */
  async repairOrphans(): Promise<void> {
    const { library, settings, watchHistory } = this.get()
    if (!settings.apiKey) return
    const orphans = new Set(watchHistory.map((h) => h.mediaId).filter((id) => !library[id]))
    await mapLimit([...orphans], 4, async (id) => {
      const [mediaType, rawId] = id.split(':')
      const tmdbId = Number(rawId)
      if (!tmdbId) return
      let entry: LibraryEntry
      try {
        if (mediaType === 'movie') {
          const m = await getMovieBasic(tmdbId)
          entry = buildLibEntry(
            tmdbId, mediaType, m.title, m.poster_path, m.backdrop_path, releaseYear(m.release_date),
            'watched', m.genres.map((g) => g.id), m.runtime,
          )
        } else if (mediaType === 'tv' || mediaType === 'anime') {
          const tv = await getTVBasic(tmdbId)
          entry = buildLibEntry(
            tmdbId, mediaType, tv.name, tv.poster_path, tv.backdrop_path, releaseYear(tv.first_air_date),
            'watched', tv.genres.map((g) => g.id), tv.episode_run_time?.find((r) => r > 0),
          )
        } else return
      } catch { return }

      // Look again: logging the play may have made an entry while we fetched, and
      // that one knows more than this one does.
      const now = this.get()
      const plays = playsOf(now.watchHistory, id)
      if (now.library[id] || plays.length === 0) return
      entry.watchedDate = latestPlayDate(now.watchHistory, id)
      if (plays.some((h) => h.episodeKey)) {
        entry.tvProgress = progressFromPlays(entry, now.watchHistory)
        entry.status = 'in_progress'
      }
      // A title rated before it existed in the library kept that rating only on the
      // play (legacy data: plays no longer carry ratings). Recover it as the title's
      // overall rating so creating the entry doesn't silently drop it.
      const rated = plays.find((h) => !h.episodeKey && (h as { rating?: number | null }).rating != null)
      if (rated) {
        entry.userRating = (rated as { rating?: number | null }).rating ?? null
        entry.userRatingAt = rated.watchedAt
      }
      await now.setLibraryEntry(entry)
      await this.settle(entry)
    })
  }

  // ── ratings / review ─────────────────────────────────────────────────────────
  // Every one of these leaves an unchanged value alone: saving a play's date or
  // note passes the current rating along, and must not move the date it was rated.

  async setOverallRating(target: MediaTarget, value: number | null): Promise<void> {
    const entry = this.ensureEntry(target, 'watchlist')
    if (entry.userRating === value) return
    await this.get().setLibraryEntry({ ...entry, userRating: value, userRatingAt: value != null ? Date.now() : null })
  }

  async setReview(target: MediaTarget, review: string): Promise<void> {
    const entry = this.ensureEntry(target, 'watchlist')
    if (entry.review === review) return
    await this.get().setLibraryEntry({ ...entry, review })
  }

  async setEpisodeRating(target: MediaTarget, epKey: string, value: number | null): Promise<void> {
    const entry = this.get().library[idOf(target)]
    if (!entry) return
    const prev = entry.tvProgress?.[epKey] ?? { watchedAt: null, rating: null, note: '' }
    if ((prev.rating ?? null) === value) return
    await this.get().setLibraryEntry({
      ...entry,
      tvProgress: { ...entry.tvProgress, [epKey]: { ...prev, rating: value, ratedAt: value != null ? Date.now() : null } },
    })
  }

  /**
   * Set the canonical rating for whatever a logged play targets: an episode's own
   * rating (tvProgress[epKey]) or, for a movie / show-level play, the title's
   * overall rating (userRating). The single entry point the LogEntryModal uses so
   * the modal never branches on movie-vs-episode itself.
   *
   * Writes ONLY to an existing library entry. A first-time watch creates the entry
   * via the caller's reconcile (reconcileMovieLog / logEpisode) before this runs,
   * so we deliberately do NOT ensureEntry here: doing so would fabricate a
   * metadata-poor entry from the bare {mediaType, tmdbId} log target (blank title,
   * no poster) which repairOrphans would then skip, leaving permanent junk.
   */
  async setLogRating(target: MediaTarget, episodeKey: string | undefined, value: number | null): Promise<void> {
    if (episodeKey) await this.setEpisodeRating(target, episodeKey, value)
    else if (this.get().library[idOf(target)]) await this.setOverallRating(target, value)
  }

  async setSeasonRating(target: MediaTarget, seasonNumber: number, value: number | null): Promise<void> {
    const entry = this.get().library[idOf(target)]
    if (!entry || (entry.seasonRatings?.[seasonNumber] ?? null) === value) return
    await this.get().setLibraryEntry({
      ...entry,
      seasonRatings: { ...entry.seasonRatings, [seasonNumber]: value },
      seasonRatedAt: { ...entry.seasonRatedAt, [seasonNumber]: value != null ? Date.now() : null },
    })
  }

  // ── lists ──────────────────────────────────────────────────────────────────
  // CustomList.itemIds is the only record of what a manual list holds. A title that
  // isn't in the library also keeps its name and poster in itemMeta.

  /** Add or remove a title ("movie:550") or an episode ("tv:1396::1:3"). A title brings its `target`. */
  async toggleListItem(list: CustomList, itemId: string, target?: MediaTarget): Promise<'added' | 'removed'> {
    const { [itemId]: _, ...itemMeta } = list.itemMeta ?? {}
    if (list.itemIds.includes(itemId)) {
      await this.get().setList({ ...list, itemIds: list.itemIds.filter((id) => id !== itemId), itemMeta })
      return 'removed'
    }
    if (target && !this.get().library[itemId]) {
      itemMeta[itemId] = {
        mediaType: target.mediaType, tmdbId: target.tmdbId, title: target.title ?? '',
        posterPath: target.posterPath ?? null, releaseYear: target.releaseYear ?? null, addedAt: Date.now(),
      }
    }
    await this.get().setList({ ...list, itemIds: [...list.itemIds, itemId], itemMeta })
    return 'added'
  }

  async createListWith(name: string, itemId: string, target?: MediaTarget): Promise<CustomList> {
    const list: CustomList = {
      id: `list:${uid()}`, name: name.trim(), description: '', createdAt: Date.now(), itemIds: [],
    }
    await this.toggleListItem(list, itemId, target)
    return list
  }

  /** Add items to a manual list, skipping those already there. Returns the count added. */
  async addItemsToList(itemIds: string[], listId: string): Promise<number> {
    const list = this.get().lists.find((l) => l.id === listId)
    if (!list || list.rules?.enabled) return 0
    const merged = [...new Set([...list.itemIds, ...itemIds])]
    const added = merged.length - list.itemIds.length
    if (added > 0) await this.get().setList({ ...list, itemIds: merged })
    return added
  }

  async removeListItem(list: CustomList, itemId: string): Promise<void> {
    if (list.rules?.enabled || !list.itemIds.includes(itemId)) return
    await this.toggleListItem(list, itemId)
  }
}
