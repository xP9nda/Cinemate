import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { getCache, setCache } from './db'
import { isSeen } from './mediaStats'
import { useStore } from './store'
import { getTitleCredits, type TitleCredits } from './tmdb'
import type { LibraryEntry, TMDbAggregateCastMember, TMDbCastMember, WatchHistoryEntry } from '../types'

// ─── The record ──────────────────────────────────────────────────────────────

/**
 * Who is in the titles the user has seen. One small record for all of them: the full
 * details of a thousand titles take minutes to fetch and a hundred megabytes to keep.
 */
export interface PeopleRecord {
  titles: Record<string, { cast: number[]; makers: number[] }>   // by library id; makers are directors, or a show's creators
  people: Record<number, [name: string, photo: string | null]>   // only those in more than one title
}

const CAST_SIZE = 15

// Hosts and guests of talk shows, people in documentaries: they are there, but don't act.
const AS_SELF = /^(self|himself|herself|themselves)\b/i

const unique = <T extends { id: number }>(people: T[]): T[] => [...new Map(people.map((p) => [p.id, p])).values()]

/** The record with more titles in it. One TMDb no longer has (null) gets nobody, so it isn't asked for again. */
export function addTitles(record: PeopleRecord, added: Map<string, TitleCredits | null>): PeopleRecord {
  const titles = { ...record.titles }
  const people = { ...record.people }
  for (const [id, title] of added) {
    // Both in order of importance: a film by billing, a show by number of episodes.
    const everyone: Array<TMDbAggregateCastMember | TMDbCastMember> = title?.aggregate_credits?.cast ?? title?.credits?.cast ?? []
    const actors = everyone.filter((c) => !AS_SELF.test('roles' in c ? c.roles[0]?.character : c.character))
    const cast = unique(actors).slice(0, CAST_SIZE)
    const makers = unique(title?.created_by ?? title?.credits?.crew.filter((c) => c.job === 'Director') ?? [])
    titles[id] = { cast: cast.map((p) => p.id), makers: makers.map((p) => p.id) }
    for (const p of [...cast, ...makers]) people[p.id] = [p.name, p.profile_path]
  }
  // Names are only shown for those in several titles, and most people are in one.
  const count = new Map<number, number>()
  for (const { cast, makers } of Object.values(titles)) {
    for (const id of new Set([...cast, ...makers])) count.set(id, (count.get(id) ?? 0) + 1)
  }
  return { titles, people: Object.fromEntries(Object.entries(people).filter(([id]) => count.get(Number(id))! > 1)) }
}

export type Who = keyof PeopleRecord['titles'][string]

/** For everyone in these titles, the ones they are in, in the order given. */
export function titlesByPerson(record: PeopleRecord | null, titles: LibraryEntry[], who: Who): Map<number, LibraryEntry[]> {
  const found = new Map<number, LibraryEntry[]>()
  for (const title of titles) {
    for (const id of record?.titles[title.id]?.[who] ?? []) {
      const theirs = found.get(id)
      if (theirs) theirs.push(title)
      else found.set(id, [title])
    }
  }
  return found
}

export const PEOPLE_KINDS = ['all', 'movies', 'tv'] as const
export type PeopleKind = typeof PEOPLE_KINDS[number]

/** The ten people in the most of these titles, as long as that is more than one. */
export function topPeople(record: PeopleRecord, titles: LibraryEntry[], who: Who, kind: PeopleKind) {
  const counted = titles.filter((e) => isSeen(e) && (kind === 'all' || (e.mediaType === 'movie') === (kind === 'movies')))
  return [...titlesByPerson(record, counted, who)]
    .filter(([, theirs]) => theirs.length > 1)
    .sort(([, a], [, b]) => b.length - a.length)
    .slice(0, 10)
    .map(([id, theirs]) => ({ id, name: record.people[id][0], photo: record.people[id][1], count: theirs.length }))
}

// ─── Reading it ──────────────────────────────────────────────────────────────

const KEY = 'tmdb:/library/people:{}'
const KEEP_MS = 10 * 365 * 24 * 60 * 60 * 1000

// The client allows 20 requests a second. Ten and a pause leave room for the page on screen.
const BATCH = 10
const PAUSE_MS = 1000

interface PeopleState {
  record: PeopleRecord | null   // null until it is loaded
  reading: boolean
  error: string | null          // why the reading stopped halfway
}

export const usePeople = create<PeopleState>(() => ({ record: null, reading: false, error: null }))

/** The titles seen, the one watched last first. */
function seenTitles(library: Record<string, LibraryEntry>, watchHistory: WatchHistoryEntry[]): LibraryEntry[] {
  const ids = new Set([...watchHistory.map((h) => h.mediaId), ...Object.keys(library)])   // history is newest first
  return [...ids].map((id) => library[id]).filter((e) => e && isSeen(e))
}

/**
 * Load the record and add the titles it doesn't have yet, a few at a time in the
 * background. Every page that shows people calls this when it opens.
 */
export async function readPeople(): Promise<void> {
  if (usePeople.getState().reading) return
  usePeople.setState({ reading: true, error: null })
  // Asked for again before every addition: clearing the cache starts it over, also halfway.
  const stored = async (): Promise<PeopleRecord> => (await getCache<PeopleRecord>(KEY)) ?? { titles: {}, people: {} }
  try {
    const record = await stored()
    usePeople.setState({ record })
    const { library, watchHistory } = useStore.getState()
    const missing = seenTitles(library, watchHistory).filter((e) => !record.titles[e.id])
    for (let i = 0; i < missing.length; i += BATCH) {
      await new Promise((r) => setTimeout(r, PAUSE_MS))
      const read = new Map<string, TitleCredits | null>()
      let failure: unknown
      await Promise.all(missing.slice(i, i + BATCH).map(async ({ id, mediaType, tmdbId }) => {
        try {
          read.set(id, await getTitleCredits(mediaType === 'movie' ? 'movie' : 'tv', tmdbId))
        } catch (err) {
          failure = err   // this title is tried again next time
        }
      }))
      if (read.size === 0) throw failure
      const next = addTitles(await stored(), read)
      setCache(KEY, next, KEEP_MS)
      usePeople.setState({ record: next })
    }
  } catch (err) {
    usePeople.setState({ error: err instanceof Error ? err.message : String(err) })
  } finally {
    usePeople.setState({ reading: false })
  }
}

/** For everyone who acts in a title seen: those titles, the one watched last first, leaving out the one given. */
export function useSeenIn(exceptId: string): Map<number, LibraryEntry[]> {
  const record = usePeople((s) => s.record)
  const library = useStore((s) => s.library)
  const watchHistory = useStore((s) => s.watchHistory)
  useEffect(() => { void readPeople() }, [])
  return useMemo(
    () => titlesByPerson(record, seenTitles(library, watchHistory).filter((e) => e.id !== exceptId), 'cast'),
    [record, library, watchHistory, exceptId]
  )
}
