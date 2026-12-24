import type { EpisodeProgress, WatchHistoryEntry } from '../types'

// The store replaces the history array on every change, so the array itself is the
// key: one grouping per change, shared by every lookup, and dropped with the array.
const groupings = new WeakMap<readonly WatchHistoryEntry[], Map<string, WatchHistoryEntry[]>>()

/**
 * Plays of a title ("tv:1396"), or of one of its episodes ("tv:1396::1:3"), in
 * history order. Scanning the whole history per title or episode instead is what
 * made every save recompute the smart lists for a third of a second.
 */
export function playsOf(history: readonly WatchHistoryEntry[], id: string): readonly WatchHistoryEntry[] {
  let byId = groupings.get(history)
  if (!byId) {
    const groups = new Map<string, WatchHistoryEntry[]>()
    const add = (key: string, h: WatchHistoryEntry): void => {
      const plays = groups.get(key)
      if (plays) plays.push(h)
      else groups.set(key, [h])
    }
    for (const h of history) {
      add(h.mediaId, h)
      if (h.episodeKey) add(`${h.mediaId}::${h.episodeKey}`, h)
    }
    groupings.set(history, groups)
    byId = groups
  }
  return byId.get(id) ?? []
}

/** How many different episodes were seen: watching one again doesn't count it twice. */
export function episodesSeen(history: readonly WatchHistoryEntry[]): number {
  return new Set(history.filter((h) => h.episodeKey).map((h) => `${h.mediaId}::${h.episodeKey}`)).size
}

/** Date of the most recent play of a title or episode, or null when it has none. */
export function latestPlayDate(history: readonly WatchHistoryEntry[], id: string): string | null {
  let best: WatchHistoryEntry | null = null
  for (const h of playsOf(history, id)) {
    if (!best || h.watchedAt > best.watchedAt) best = h
  }
  return best ? best.watchedAtDT : null
}

/**
 * Each episode's most recent play date, counting only plays at or after `since`.
 * A show being rewatched passes its rewatch start, so plays from an earlier
 * watch-through never mark current progress.
 */
export function latestEpisodePlays(
  history: readonly WatchHistoryEntry[],
  mediaId: string,
  since = 0,
): Map<string, string> {
  const best = new Map<string, WatchHistoryEntry>()
  for (const h of playsOf(history, mediaId)) {
    if (!h.episodeKey || h.watchedAt < since) continue
    const cur = best.get(h.episodeKey)
    if (!cur || h.watchedAt > cur.watchedAt) best.set(h.episodeKey, h)
  }
  return new Map([...best].map(([key, h]) => [key, h.watchedAtDT]))
}

/**
 * Is logging this episode another watch of it rather than a first watch? True
 * when the episode still carries a watched marker, or when history already holds
 * a play of it. The history half is what covers a show mid-rewatch: startRewatch
 * clears the markers but keeps the plays, so the marker alone would read a
 * re-logged episode as a first watch. Used to seed the log modal's Rewatch
 * toggle - the user can still flip it.
 */
export function isEpisodeRewatch(
  history: readonly WatchHistoryEntry[],
  mediaId: string,
  episodeKey: string,
  tvProgress?: Record<string, EpisodeProgress> | null,
): boolean {
  return !!tvProgress?.[episodeKey]?.watchedAt || playsOf(history, `${mediaId}::${episodeKey}`).length > 0
}
