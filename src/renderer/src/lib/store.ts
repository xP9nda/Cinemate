import { create } from 'zustand'
import type { LibraryEntry, WatchHistoryEntry, CustomList, AppSettings, CollectionEntry, AccentColor, Theme, WatchStatus, RatingSystem, TMDbSeason } from '../types'
import * as db from './db'
import { setApiKey, setCountry, setTTL } from './tmdb'
import { computeRuleItemIds, arraysEqualSet } from './rulesEngine'
import { DEFAULT_PAGINATION, convertRating, countryOf, normalizeTag, ratingDateProxy, parseDateMs } from './utils'
import { latestEpisodePlays, latestPlayDate, playsOf } from './plays'
import { MediaActions, hasUserData, type MediaTarget, type CatalogEpisode } from './mediaActions'
import { computeEntryStats, watchedEpisodeCount } from './mediaStats'

// Debounce + cooldown for the "aired since watched" scan. Module-scoped so the
// Home and Library mount triggers share one guard: rapid navigation coalesces
// into a single trailing run, and the cooldown stops it re-scanning on every
// visit (episodes air on an hours/days scale, not per navigation).
const AIRED_SCAN_DEBOUNCE_MS = 800
const AIRED_SCAN_COOLDOWN_MS = 5 * 60 * 1000
let airedScanTimer: ReturnType<typeof setTimeout> | null = null
let airedScanLastRun = 0
let airedScanInFlight = false

function buildCollectionMediaIds(collection: CollectionEntry[]): Set<string> {
  const set = new Set<string>()
  for (const c of collection) if (c.mediaId) set.add(c.mediaId)
  return set
}

/** Swap in the new versions of existing items where they stand, and add the others at the end. */
function upsert<T extends { id: string }>(items: T[], changed: T[]): T[] {
  const left = new Map(changed.map((c) => [c.id, c]))
  const next = items.map((item) => {
    const c = left.get(item.id)
    left.delete(item.id)
    return c ?? item
  })
  return [...next, ...left.values()]
}

/** Do two versions of an entry add up to the same runtime and episode totals? */
function sameWatchState(a: LibraryEntry, b: LibraryEntry): boolean {
  return a.runtime === b.runtime
    && (a.mediaType === 'movie' ? a.status === b.status : a.tvProgress === b.tvProgress)
}

function sameTotals(a?: { total: number; watched: number }, b?: { total: number; watched: number }): boolean {
  return a?.total === b?.total && a?.watched === b?.watched
}

/**
 * Date an entry's ratings that predate rating timestamps, so the Stats "Average
 * Rating Over Time" chart can place them. When an old rating was given is unknown,
 * so it is taken to be the latest watch of that title or episode, then the entry's
 * own dates. `history` is newest first.
 */
function withRatingDates(entry: LibraryEntry, history: WatchHistoryEntry[]): LibraryEntry {
  const lastPlay = (id: string): number | undefined => playsOf(history, id)[0]?.watchedAt
  const titleDate = lastPlay(entry.id) ?? ratingDateProxy(entry)
  const next = { ...entry }
  if (entry.userRating != null) next.userRatingAt ??= titleDate
  if (entry.tvProgress) {
    next.tvProgress = Object.fromEntries(Object.entries(entry.tvProgress).map(([key, p]) => [
      key,
      p.rating != null && p.ratedAt == null
        ? { ...p, ratedAt: lastPlay(`${entry.id}::${key}`) ?? parseDateMs(p.watchedAt) ?? titleDate }
        : p,
    ]))
  }
  for (const [season, rating] of Object.entries(entry.seasonRatings ?? {})) {
    if (rating == null || entry.seasonRatedAt?.[Number(season)] != null) continue
    next.seasonRatedAt = { ...next.seasonRatedAt, [season]: titleDate }
  }
  return next
}

export interface AppStore {
  // Settings
  settings: AppSettings
  settingsLoaded: boolean

  // User data
  library: Record<string, LibraryEntry>
  watchHistory: WatchHistoryEntry[]     // newest first
  lists: CustomList[]
  collection: CollectionEntry[]
  collectionMediaIds: Set<string>

  // UI state
  sidebarOpen: boolean

  // Initializer
  init: () => Promise<void>

  // Settings actions
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>
  setRatingSystem: (to: RatingSystem) => Promise<void>

  // Library actions
  setLibraryEntry: (entry: LibraryEntry) => Promise<void>
  removeLibraryEntry: (id: string) => Promise<void>
  removeFromWatchlist: (id: string) => Promise<void>

  // History actions
  addHistory: (added: WatchHistoryEntry | WatchHistoryEntry[]) => Promise<void>
  removeHistory: (id: string) => Promise<void>
  bulkRemoveHistory: (ids: string[]) => Promise<void>
  bulkSetHistoryRating: (ids: string[], rating: number | null) => Promise<number>
  bulkSetHistoryRewatch: (ids: string[], isRewatch: boolean) => Promise<void>
  bulkUpdateHistoryTags: (ids: string[], add: string[], remove: string[]) => Promise<void>
  repairOrphans: () => Promise<void>

  // List actions
  setList: (list: CustomList) => Promise<void>
  removeList: (id: string) => Promise<void>
  recomputeAutoLists: () => Promise<void>

  // Collection actions
  setCollectionEntry: (entry: CollectionEntry) => Promise<void>
  removeCollectionEntry: (id: string) => Promise<void>

  // UI
  setSidebarOpen: (open: boolean) => void

  // Data management
  exportData: () => Promise<string>
  importData: (backup: Partial<db.UserData>) => Promise<void>
  clearData: () => Promise<void>

  // Unified media actions - the single source of truth, delegated to MediaActions.
  // Components call these instead of hand-rolling setLibraryEntry/addHistory flows.
  setStatus: (target: MediaTarget, status: WatchStatus) => Promise<void>
  toggleWatchlist: (target: MediaTarget) => Promise<'added' | 'removed'>
  dropMedia: (target: MediaTarget) => Promise<void>
  undropMedia: (target: MediaTarget) => Promise<void>
  reconcileMovieLog: (target: MediaTarget, histEntry: WatchHistoryEntry) => Promise<void>
  logEpisode: (target: MediaTarget, histEntry: WatchHistoryEntry, episodeCatalog?: CatalogEpisode[]) => Promise<void>
  reconcileCaughtUp: (target: MediaTarget) => Promise<void>
  // Debounced + cooldown-throttled scheduler for the "revive watched shows whose
  // next episode has aired" scan. Views call it freely on mount; it coalesces.
  reconcileAiredSinceWatched: () => void
  replayEpisode: (target: MediaTarget, epKey: string, epTitle: string) => Promise<void>
  removeEpisodePlays: (target: MediaTarget, epKey: string) => Promise<void>
  logAllEpisodes: (target: MediaTarget, seasons?: TMDbSeason[]) => Promise<number>
  startRewatch: (target: MediaTarget, startedAt?: number) => Promise<void>
  undoRewatch: (target: MediaTarget) => Promise<void>
  setOverallRating: (target: MediaTarget, value: number | null) => Promise<void>
  setReview: (target: MediaTarget, review: string) => Promise<void>
  setEpisodeRating: (target: MediaTarget, epKey: string, value: number | null) => Promise<void>
  setSeasonRating: (target: MediaTarget, seasonNumber: number, value: number | null) => Promise<void>
  setLogRating: (target: MediaTarget, episodeKey: string | undefined, value: number | null) => Promise<void>
  toggleListItem: (list: CustomList, itemId: string, target?: MediaTarget) => Promise<'added' | 'removed'>
  createListWith: (name: string, itemId: string, target?: MediaTarget) => Promise<CustomList>
  addItemsToList: (itemIds: string[], listId: string) => Promise<number>
  removeListItem: (list: CustomList, itemId: string) => Promise<void>
}

const DEFAULT_SETTINGS: AppSettings = {
  apiKey: null,
  omdbKey: null,
  username: 'Guest',
  avatar: null,
  theme: 'dark',
  ratingSystem: '10star',
  defaultMedia: 'all',
  spoilerProtection: { episodeTitles: false, episodeDescriptions: false, mediaDescriptions: false, ratings: false, actorEpisodeCounts: false, seasonDescriptions: false, seasonDescriptionRevealAt: 'started' },
  seasonDisplay: 'start_expanded',
  showSeasonMetadata: true,
  showSeasonOverview: true,
  timeFormat: '12h',
  logGroupBy: 'month',
  accentColor: 'purple',
  customTags: [],
  autoRemoveWatchlist: true,
  allowFutureDates: false,
  autoScrollToNextEpisode: true,
  markCaughtUpAsWatched: true,
  cacheTTL: { search: 1, detail: 7, genres: 30 },
  pagination: DEFAULT_PAGINATION,
  sidebarConfig: { order: [], hidden: [] },
  setupComplete: false,
  ratingTimestampsBackfilled: false,
}

export const useStore = create<AppStore>()((set, get) => {
  const media = new MediaActions(get)

  // Writes show up on screen at once; db saves the file in the background.
  const putEntries = (entries: LibraryEntry[]): void => {
    db.setLibraryEntries(entries)
    set((s) => ({ library: { ...s.library, ...Object.fromEntries(entries.map((e) => [e.id, e])) } }))
  }

  // Every change to a single entry goes through here. The entry carries its own
  // runtime and episode totals; when its watch state changes they are worked out
  // again in the background, so no action ever waits on TMDb for them.
  const saveEntry = (entry: LibraryEntry): void => {
    const prev = get().library[entry.id]
    putEntries([entry])
    if (entry.runtime && prev?.runtimeStats && prev.episodeStats && sameWatchState(prev, entry)) return
    void computeEntryStats(entry).then((stats) => {
      const cur = get().library[entry.id]
      // Nothing to go on: leave the entry as it is, so a later write tries again. And a
      // newer change to the watch state has started a count of its own.
      if (!stats || !cur || !sameWatchState(cur, entry)) return
      if (cur.runtime === stats.runtime && sameTotals(cur.runtimeStats, stats.runtimeStats)
        && sameTotals(cur.episodeStats, stats.episodeStats)) return
      putEntries([{ ...cur, ...stats }])
    })
  }

  // After plays are removed, bring the title's markers, date and status back in line
  // with the plays it has left. `episodeKeys` are the episodes that lost a play;
  // every other episode is left exactly as it is.
  const syncAfterRemoval = async (id: string, episodeKeys: Set<string>): Promise<void> => {
    const { library, watchHistory, lists } = get()
    const entry = library[id]
    if (!entry) return
    const next = { ...entry }

    // Only plays of the current watch-through mark an episode as watched, so removing
    // a rewatch play can't fall back onto the one from years ago.
    const latest = latestEpisodePlays(watchHistory, id, entry.rewatchStartedAt)
    for (const key of episodeKeys) {
      const p = next.tvProgress?.[key]
      const watchedAt = latest.get(key) ?? null
      if (!p || p.watchedAt === watchedAt) continue
      next.tvProgress = { ...next.tvProgress, [key]: { ...p, watchedAt } }
      // Keep the record of an unwatched episode only for what else it holds.
      if (!watchedAt && p.rating == null && !p.note && p.runtime == null) delete next.tvProgress[key]
    }

    const seen = entry.status === 'watched' || entry.status === 'in_progress'
    if (seen && playsOf(watchHistory, id).length === 0 && watchedEpisodeCount(next) === 0) {
      if (!hasUserData(next, lists)) return get().removeLibraryEntry(id)
      next.status = 'watchlist'
      next.watchedDate = null
    } else if (entry.status === 'watched') {
      if (watchedEpisodeCount(next, true) < watchedEpisodeCount(entry, true)) next.status = 'in_progress'
      else next.watchedDate = latestPlayDate(watchHistory, id) ?? next.watchedDate
    }
    saveEntry(next)
  }

  return {
    settings: DEFAULT_SETTINGS,
    settingsLoaded: false,
    library: {},
    watchHistory: [],
    lists: [],
    collection: [],
    collectionMediaIds: new Set<string>(),
    sidebarOpen: true,

    // Also runs again after an import. The slices are deliberately NOT emptied (nor
    // settingsLoaded reset) first: that would unmount everything waiting on them,
    // including the setup wizard, which would snap back to its welcome screen. The
    // previous data simply stays on screen until the fresh data replaces it.
    init: async () => {
      const data = await db.initStorage()
      const settings: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...data.settings,
        // Deep-merge nested objects so settings added in newer versions get
        // their defaults instead of being dropped by the shallow spread.
        spoilerProtection: { ...DEFAULT_SETTINGS.spoilerProtection, ...data.settings.spoilerProtection },
      }
      setApiKey(settings.apiKey)
      setTTL(settings.cacheTTL)
      setCountry(countryOf(settings))
      applyTheme(settings.theme)
      applyAccentColor(settings.accentColor)

      const watchHistory = data.watchHistory.sort((a, b) => b.watchedAt - a.watchedAt)
      let entries = data.library
      // Once only: ratings are dated when they are given, so just old data needs it.
      if (!settings.ratingTimestampsBackfilled) {
        entries = entries.map((e) => withRatingDates(e, watchHistory))
        settings.ratingTimestampsBackfilled = true
        db.setLibraryEntries(entries)
        db.setSettings({ ratingTimestampsBackfilled: true })
      }

      set({
        settings,
        settingsLoaded: true,
        library: Object.fromEntries(entries.map((e) => [e.id, e])),
        watchHistory,
        lists: data.lists,
        collection: data.collection,
        collectionMediaIds: buildCollectionMediaIds(data.collection),
      })

      // Recompute any rule-based lists in case underlying data changed externally
      await get().recomputeAutoLists()

      // Silently restore library entries for any orphaned history records
      media.repairOrphans().catch(() => { /* best-effort */ })

      // Bring caught-up shows back to in_progress once a new episode has aired, so
      // they resurface in Continue Watching rather than staying buried in Watched.
      // Goes through the debounced scheduler so the landing view's mount trigger
      // dedupes against this launch scan instead of running it twice.
      get().reconcileAiredSinceWatched()

      db.pruneCache(settings.cacheTTL.detail * 24 * 60 * 60 * 1000).catch(() => { /* next start tries again */ })
    },

    updateSettings: async (patch) => {
      set((s) => ({ settings: { ...s.settings, ...patch } }))
      db.setSettings(patch)
      if (patch.apiKey !== undefined) setApiKey(patch.apiKey)
      if (patch.cacheTTL !== undefined) setTTL(patch.cacheTTL)
      if ('country' in patch) setCountry(countryOf(get().settings))
      if (patch.theme !== undefined) applyTheme(patch.theme)
      if (patch.accentColor !== undefined) applyAccentColor(patch.accentColor)
    },

    // Switch rating scale and convert everything measured in it: each title's ratings
    // (overall, per episode, per season) and the rating rules of smart lists.
    setRatingSystem: async (to) => {
      const { library, lists, settings: { ratingSystem: from } } = get()
      if (from === to) return
      const convert = <T,>(r: T): T | number => typeof r === 'number' ? convertRating(r, from, to) : r
      const convertAll = (ratings: Record<number, number | null>): Record<number, number | null> =>
        Object.fromEntries(Object.entries(ratings).map(([k, r]) => [k, convert(r)]))

      putEntries(Object.values(library).map((e) => ({
        ...e,
        userRating: convert(e.userRating),
        seasonRatings: convertAll(e.seasonRatings ?? {}),
        tvProgress: e.tvProgress && Object.fromEntries(
          Object.entries(e.tvProgress).map(([k, p]) => [k, { ...p, rating: convert(p.rating) }])
        ),
      })))
      const converted = lists.flatMap((l) => !l.rules ? [] : [{
        ...l,
        rules: {
          ...l.rules,
          rules: l.rules.rules.map((r) => r.field !== 'userRating' ? r
            : { ...r, value: convert(r.value), value2: convert(r.value2), values: r.values?.map(convert) }),
        },
      }])
      db.setLists(converted)
      set((s) => ({ lists: upsert(s.lists, converted) }))
      await get().updateSettings({ ratingSystem: to })
      await get().recomputeAutoLists()
    },

    setLibraryEntry: async (entry) => {
      // Maintain prevStatus centrally so every "add to watchlist" path gets it for free:
      // when an entry enters the watchlist, stamp the status it's leaving so
      // removeFromWatchlist can restore it exactly. It's only meaningful while on the
      // watchlist, so clear it on any other status. Re-saving an already-watchlisted entry
      // leaves the recorded prevStatus untouched.
      const prev = get().library[entry.id]
      let next = entry
      if (entry.status === 'watchlist') {
        if (prev && prev.status !== 'watchlist') next = { ...entry, prevStatus: prev.status }
      } else if (entry.prevStatus !== undefined) {
        next = { ...entry, prevStatus: undefined }
      }
      saveEntry(next)
      await get().recomputeAutoLists()
    },

    // Take a title out of the library together with its plays: left behind, they
    // would bring it back the next time orphaned plays are repaired. Manual lists
    // keep it, with a copy of its name and poster to show it by; they lose its
    // episodes, which can only be shown from the entry.
    removeLibraryEntry: async (id) => {
      const { library, watchHistory, lists } = get()
      const entry = library[id]
      if (!entry) return
      const isEpisode = (itemId: string): boolean => itemId.startsWith(`${id}::`)
      const { mediaType, tmdbId, title, posterPath, releaseYear, addedDate } = entry
      const changedLists = lists
        .filter((l) => !l.rules?.enabled && l.itemIds.some((i) => i === id || isEpisode(i)))
        .map((l) => ({
          ...l,
          itemIds: l.itemIds.filter((i) => !isEpisode(i)),
          itemMeta: l.itemIds.includes(id)
            ? { ...l.itemMeta, [id]: { mediaType, tmdbId, title, posterPath, releaseYear, addedAt: addedDate } }
            : l.itemMeta,
        }))
      const plays = playsOf(watchHistory, id)
      db.removeLibraryEntry(id)
      if (plays.length > 0) db.removeHistoryEntries(plays.map((h) => h.id))
      if (changedLists.length > 0) db.setLists(changedLists)
      set((s) => {
        const { [id]: _, ...rest } = s.library
        return {
          library: rest,
          watchHistory: plays.length > 0 ? s.watchHistory.filter((h) => h.mediaId !== id) : s.watchHistory,
          lists: upsert(s.lists, changedLists),
        }
      })
      await get().recomputeAutoLists()
    },

    // Remove an entry from the watchlist. Watchlist membership is just
    // `status === 'watchlist'`, so this is a status change, never a blanket delete: if
    // the title was watched, or the user wrote or rated something, we keep it and
    // demote to the status its data implies. Only a bare watchlist item - nothing to
    // lose - is deleted. Every "remove from watchlist" entry point routes through here
    // so they behave the same.
    removeFromWatchlist: async (id) => {
      const { library, watchHistory, lists } = get()
      const entry = library[id]
      if (entry?.status !== 'watchlist') return
      const hasPlays = playsOf(watchHistory, id).length > 0
      const hasProgress = watchedEpisodeCount(entry) > 0
      if (!hasPlays && !hasProgress && !hasUserData(entry, lists)) return get().removeLibraryEntry(id)

      // Restore the status the entry had before it entered the watchlist (prevStatus), so
      // watched/in_progress/dropped -> watchlist -> remove round-trips exactly. If none was
      // recorded (imported data, or added straight to the watchlist) fall back to deriving
      // from the data: we can't verify "fully watched" for a show here - that needs the
      // TMDb episode list - so a show with episode progress restores as in_progress rather
      // than fabricating a completion that would pollute stats and watched-based lists.
      // Movies (binary) and episode-less shows go to watched.
      const status: WatchStatus = entry.prevStatus && entry.prevStatus !== 'watchlist'
        ? entry.prevStatus
        : hasProgress ? 'in_progress' : 'watched'
      const watchedDate = status === 'watched'
        ? (entry.watchedDate ?? latestPlayDate(watchHistory, id))
        : entry.watchedDate
      await get().setLibraryEntry({ ...entry, status, watchedDate })
    },

    // Add plays, or save edited ones (same id).
    addHistory: async (added) => {
      const plays = Array.isArray(added) ? added : [added]
      const ids = new Set(plays.map((p) => p.id))
      const before = get().watchHistory
      db.setHistoryEntries(plays)
      set({
        watchHistory: [...plays, ...before.filter((h) => !ids.has(h.id))].sort((a, b) => b.watchedAt - a.watchedAt),
      })

      // Mirror play dates onto the library entry so the two never diverge: a watched
      // title's watchedDate and a watched episode's marker are both its most recent
      // play. An episode without a marker stays unwatched here; logEpisode decides
      // that. Ratings are never carried from a play - a play has none.
      const { library, watchHistory } = get()
      for (const id of new Set(plays.map((p) => p.mediaId))) {
        const entry = library[id]
        if (!entry) continue
        const next = { ...entry }
        if (entry.status === 'watched') next.watchedDate = latestPlayDate(watchHistory, id)
        const latest = latestEpisodePlays(watchHistory, id, entry.rewatchStartedAt)
        for (const { id: playId, mediaId, episodeKey: key, watchedAtDT } of plays) {
          const p = mediaId === id && key ? next.tvProgress?.[key] : undefined
          if (!p?.watchedAt || !key) continue
          // No play left in the current watch-through means this one was edited to a
          // date before it began. Follow it: a corrected date doesn't unwatch anything.
          const watchedAt = latest.get(key)
            ?? (before.find((h) => h.id === playId)?.watchedAtDT === p.watchedAt ? watchedAtDT : p.watchedAt)
          if (watchedAt !== p.watchedAt) next.tvProgress = { ...next.tvProgress, [key]: { ...p, watchedAt } }
        }
        if (next.watchedDate !== entry.watchedDate || next.tvProgress !== entry.tvProgress) saveEntry(next)
      }
      await get().recomputeAutoLists()

      // Self-heal: if a play has no library entry, fetch TMDb metadata and create
      // one. Avoids the watch log rendering raw `movie:{id}` ids.
      if (plays.some((p) => !library[p.mediaId])) {
        media.repairOrphans().catch(() => { /* best-effort */ })
      }
    },

    repairOrphans: () => media.repairOrphans(),

    removeHistory: (id) => get().bulkRemoveHistory([id]),

    bulkRemoveHistory: async (ids) => {
      const gone = new Set(ids)
      const episodesByTitle = new Map<string, Set<string>>()
      for (const h of get().watchHistory) {
        if (!gone.has(h.id)) continue
        const keys = episodesByTitle.get(h.mediaId) ?? new Set<string>()
        if (h.episodeKey) keys.add(h.episodeKey)
        episodesByTitle.set(h.mediaId, keys)
      }
      db.removeHistoryEntries(ids)
      set((s) => ({ watchHistory: s.watchHistory.filter((h) => !gone.has(h.id)) }))
      for (const [id, keys] of episodesByTitle) await syncAfterRemoval(id, keys)
      await get().recomputeAutoLists()
    },

    // Set the canonical rating for the things a set of plays refer to. There is no
    // per-play rating: a movie/show-level play maps to the title's overall rating
    // (userRating); an episode play maps to that episode's rating
    // (tvProgress[episodeKey]). Plays themselves are never written. Returns how many
    // selected plays were actually rated (their library entry exists) so the caller
    // can report honestly rather than claiming success for plays it couldn't touch.
    bulkSetHistoryRating: async (ids, rating) => {
      const idSet = new Set(ids)
      const { watchHistory, library } = get()
      const patches: Record<string, LibraryEntry> = {}
      const ratedAt = rating != null ? Date.now() : null
      let applied = 0
      let orphans = false
      for (const h of watchHistory) {
        if (!idSet.has(h.id)) continue
        const lib = patches[h.mediaId] ?? library[h.mediaId]
        if (!lib) { orphans = true; continue }
        applied++
        if (h.episodeKey) {
          // The episode may lack a progress record (e.g. a play from before the current
          // rewatch). Make one so the rating lands, without marking it watched again.
          const prog = lib.tvProgress?.[h.episodeKey] ?? {
            watchedAt: h.watchedAt >= (lib.rewatchStartedAt ?? 0) ? h.watchedAtDT : null, note: '', rating: null,
          }
          if (prog.rating !== rating) {
            patches[h.mediaId] = {
              ...lib,
              tvProgress: { ...lib.tvProgress, [h.episodeKey]: { ...prog, rating, ratedAt } },
            }
          }
        } else if (lib.userRating !== rating) {
          patches[h.mediaId] = { ...lib, userRating: rating, userRatingAt: ratedAt }
        }
      }
      const changed = Object.values(patches)
      if (changed.length > 0) {
        putEntries(changed)
        await get().recomputeAutoLists()
      }
      // Heal any orphaned titles (no library entry) at the source so they become
      // rateable next time; best-effort, runs in the background.
      if (orphans) media.repairOrphans().catch(() => { /* best-effort */ })
      return applied
    },

    bulkSetHistoryRewatch: async (ids, isRewatch) => {
      const idSet = new Set(ids)
      const updated = get().watchHistory
        .filter((h) => idSet.has(h.id) && !!h.isRewatch !== isRewatch)
        .map((h) => ({ ...h, isRewatch: isRewatch || undefined }))
      if (updated.length === 0) return
      db.setHistoryEntries(updated)
      set((s) => ({ watchHistory: upsert(s.watchHistory, updated) }))
    },

    // Add and/or remove tags across a set of plays. Tags are normalized to match how
    // the log modal stores them.
    bulkUpdateHistoryTags: async (ids, add, remove) => {
      const idSet = new Set(ids)
      const addList = add.map(normalizeTag).filter(Boolean)
      const removeSet = new Set(remove)
      const updated: WatchHistoryEntry[] = []
      for (const h of get().watchHistory) {
        if (!idSet.has(h.id)) continue
        const before = h.tags ?? []
        const tags = [...new Set([...before.filter((t) => !removeSet.has(t)), ...addList])]
        // Skip entries whose tag set is unchanged so their row identity is preserved.
        if (tags.length === before.length && tags.every((t) => before.includes(t))) continue
        updated.push({ ...h, tags: tags.length > 0 ? tags : undefined })
      }
      if (updated.length === 0) return
      db.setHistoryEntries(updated)
      set((s) => ({ watchHistory: upsert(s.watchHistory, updated) }))
    },

    setList: async (list) => {
      const { library, watchHistory } = get()
      // A smart list's items always come from its rules, never from the caller.
      const next = list.rules?.enabled
        ? { ...list, itemIds: computeRuleItemIds(library, watchHistory, list.rules) }
        : list
      db.setLists([next])
      set((s) => ({ lists: upsert(s.lists, [next]) }))
    },

    removeList: async (id) => {
      db.removeList(id)
      set((s) => ({ lists: s.lists.filter((l) => l.id !== id) }))
    },

    recomputeAutoLists: async () => {
      const { lists, library, watchHistory } = get()
      const updates: CustomList[] = []
      for (const list of lists) {
        if (!list.rules?.enabled) continue
        const itemIds = computeRuleItemIds(library, watchHistory, list.rules)
        if (!arraysEqualSet(itemIds, list.itemIds)) updates.push({ ...list, itemIds })
      }
      if (updates.length === 0) return
      db.setLists(updates)
      set((s) => ({ lists: upsert(s.lists, updates) }))
    },

    setCollectionEntry: async (entry) => {
      db.setCollectionEntries([entry])
      set((s) => {
        const collection = upsert(s.collection, [entry])
        return { collection, collectionMediaIds: buildCollectionMediaIds(collection) }
      })
    },

    removeCollectionEntry: async (id) => {
      db.removeCollectionEntry(id)
      set((s) => {
        const collection = s.collection.filter((c) => c.id !== id)
        return { collection, collectionMediaIds: buildCollectionMediaIds(collection) }
      })
    },

    setSidebarOpen: (open) => set({ sidebarOpen: open }),

    exportData: async () => JSON.stringify(db.exportAll(), null, 2),

    importData: async (backup) => {
      await db.importAll(backup)
      await get().init()
    },

    clearData: async () => {
      await db.clearAllUserData()
      set({ library: {}, watchHistory: [], lists: [], collection: [], collectionMediaIds: new Set<string>() })
    },

    // ── Unified media actions (delegate to the MediaActions controller) ──────────
    setStatus: (target, status) => media.setStatus(target, status),
    toggleWatchlist: (target) => media.toggleWatchlist(target),
    dropMedia: (target) => media.drop(target),
    undropMedia: (target) => media.undrop(target),
    reconcileMovieLog: (target, histEntry) => media.reconcileMovieLog(target, histEntry),
    logEpisode: (target, histEntry, episodeCatalog) => media.logEpisode(target, histEntry, episodeCatalog),
    reconcileCaughtUp: (target) => media.reconcileCaughtUp(target),
    reconcileAiredSinceWatched: () => {
      if (airedScanTimer) clearTimeout(airedScanTimer)
      airedScanTimer = setTimeout(() => {
        airedScanTimer = null
        // Skip if one is running or one finished within the cooldown window.
        if (airedScanInFlight || Date.now() - airedScanLastRun < AIRED_SCAN_COOLDOWN_MS) return
        airedScanInFlight = true
        media.reconcileAiredSinceWatched()
          .catch(() => { /* best-effort */ })
          .finally(() => { airedScanInFlight = false; airedScanLastRun = Date.now() })
      }, AIRED_SCAN_DEBOUNCE_MS)
    },
    replayEpisode: (target, epKey, epTitle) => media.replayEpisode(target, epKey, epTitle),
    removeEpisodePlays: (target, epKey) => media.removeEpisodePlays(target, epKey),
    logAllEpisodes: (target, seasons) => media.logAllEpisodes(target, seasons),
    startRewatch: (target, startedAt) => media.startRewatch(target, startedAt),
    undoRewatch: (target) => media.undoRewatch(target),
    setOverallRating: (target, value) => media.setOverallRating(target, value),
    setReview: (target, review) => media.setReview(target, review),
    setEpisodeRating: (target, epKey, value) => media.setEpisodeRating(target, epKey, value),
    setSeasonRating: (target, seasonNumber, value) => media.setSeasonRating(target, seasonNumber, value),
    setLogRating: (target, episodeKey, value) => media.setLogRating(target, episodeKey, value),
    toggleListItem: (list, itemId, target) => media.toggleListItem(list, itemId, target),
    createListWith: (name, itemId, target) => media.createListWith(name, itemId, target),
    addItemsToList: (itemIds, listId) => media.addItemsToList(itemIds, listId),
    removeListItem: (list, itemId) => media.removeListItem(list, itemId),
  }
})

const ACCENT_COLORS: Record<string, { primary: string; foreground: string }> = {
  purple: { primary: '262 33% 66%', foreground: '228 22% 12%' },
  blue:   { primary: '210 72% 62%', foreground: '228 22% 12%' },
  green:  { primary: '152 58% 52%', foreground: '228 22% 12%' },
  orange: { primary: '27 85% 62%',  foreground: '228 22% 12%' },
  pink:   { primary: '330 62% 65%', foreground: '228 22% 12%' },
  red:    { primary: '0 60% 62%',   foreground: '228 22% 12%' },
}

function applyAccentColor(color: AccentColor): void {
  const root = document.documentElement
  const accent = ACCENT_COLORS[color] ?? ACCENT_COLORS.purple
  root.style.setProperty('--primary', accent.primary)
  root.style.setProperty('--accent', accent.primary)
  root.style.setProperty('--ring', accent.primary)
  root.style.setProperty('--primary-foreground', accent.foreground)
  root.style.setProperty('--accent-foreground', accent.foreground)
}

/** Show a theme, and let the main process know so the next start opens in it (no white or dark flash). */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
  window.electron.meta.setTheme(theme).catch(() => { /* only costs a flash */ })
}
