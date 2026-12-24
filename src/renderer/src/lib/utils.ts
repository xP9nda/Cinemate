import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { differenceInYears, format, formatDistanceToNow, parseISO } from 'date-fns'
import type { KeyboardEvent } from 'react'
import type { AppSettings, LibraryEntry, PaginationSettings, RatingSystem, TimeFormat } from '../types'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** The library entry of a TMDb title. A show can be in there as a TV show or as anime. */
export function entryOf(library: Record<string, LibraryEntry>, type: string | undefined, tmdbId: number): LibraryEntry | undefined {
  return type === 'tv' || type === 'anime'
    ? library[`tv:${tmdbId}`] ?? library[`anime:${tmdbId}`]
    : library[`movie:${tmdbId}`]
}

// Default page size per paginated view. 0 in settings means "show all".
export const DEFAULT_PAGINATION: PaginationSettings = {
  library: 50,
  log: 50,
  lists: 50,
  listItems: 100,
  collection: 50,
}

// Page-size options offered in Settings. '0' (-> All) disables paging.
export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200, 0] as const

// Resolve a stored pagination value to an effective limit. A missing value
// falls back to the default; 0 (or negative) means "no limit" -> Infinity, so
// `slice(0, limit)` returns everything and "Load More" never appears.
export function resolvePageSize(size: number | undefined, fallback: number): number {
  const n = size ?? fallback
  return n <= 0 ? Infinity : n
}

export const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p'

export function posterUrl(path: string | null | undefined, size: 'w92' | 'w185' | 'w300' | 'w500' | 'original' = 'w300'): string {
  if (!path) return ''
  return `${TMDB_IMAGE_BASE}/${size}${path}`
}

export function backdropUrl(path: string | null | undefined, size: 'w300' | 'w780' | 'w1280' | 'original' = 'w1280'): string {
  if (!path) return ''
  return `${TMDB_IMAGE_BASE}/${size}${path}`
}

export function profileUrl(path: string | null | undefined, size: 'w45' | 'w185' | 'h632' = 'w185'): string {
  if (!path) return ''
  return `${TMDB_IMAGE_BASE}/${size}${path}`
}

export function uid(): string {
  return crypto.randomUUID()
}

/** Run `fn` over `items` with at most `limit` in progress at once. Results keep the input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** A choice saved in localStorage, or the fallback when it is missing or no longer offered. */
export function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = localStorage.getItem(key) as T
  return allowed.includes(v) ? v : fallback
}

export function fmtDate(dt: string | number | null | undefined, fmt = 'MMM d, yyyy'): string {
  if (!dt) return ''
  try {
    const d = typeof dt === 'number' ? new Date(dt) : parseISO(dt as string)
    return format(d, fmt)
  } catch {
    return ''
  }
}

/** date-fns pattern for a time of day, following the 12/24-hour setting. */
export function timePattern(timeFormat: TimeFormat): string {
  return timeFormat === '24h' ? 'HH:mm' : 'h:mm a'
}

export function fmtRelative(dt: string | number | null | undefined): string {
  if (!dt) return ''
  try {
    const d = typeof dt === 'number' ? new Date(dt) : parseISO(dt as string)
    return formatDistanceToNow(d, { addSuffix: true })
  } catch {
    return ''
  }
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function fmtRuntime(minutes: number | null | undefined): string {
  if (!minutes) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

/** "1:3" -> "S1E3" */
export function episodeLabel(episodeKey: string): string {
  const [season, episode] = episodeKey.split(':')
  return `S${season}E${episode}`
}

export function fmtRating(r: number | null | undefined, system: RatingSystem = '10star'): string {
  if (r == null) return 'N/A'
  if (system === '5star') return `${r}/5`
  return `${r}/10`
}

/** TMDb's community score (always out of 10) in the user's rating scale. */
export function fmtScore(voteAverage: number, system: RatingSystem): string {
  return system === '5star' ? `${(voteAverage / 2).toFixed(1)}/5` : `${voteAverage.toFixed(1)}/10`
}

/** "1,234 votes" */
export function fmtVotes(n: number): string {
  return `${n.toLocaleString()} vote${n === 1 ? '' : 's'}`
}

/** Move a rating to the other scale: whole numbers out of 10, half stars out of 5. */
export function convertRating(r: number, from: RatingSystem, to: RatingSystem): number {
  if (from === to) return r
  return to === '10star' ? Math.round(r * 2) : Math.round(r) / 2
}

// The single canonical rating for whatever a watch-history play / list row refers
// to: an episode's own rating (tvProgress[epKey].rating) when episodeKey is given,
// otherwise the title's overall rating (userRating). Ratings live only on the
// library entry - plays never carry one - so every "rating to show for this row"
// read goes through here instead of re-inlining the branch.
export function effectiveRating(
  entry: LibraryEntry | null | undefined,
  episodeKey?: string | null,
): number | null {
  if (!entry) return null
  if (episodeKey) return entry.tvProgress?.[episodeKey]?.rating ?? null
  return entry.userRating ?? null
}

/** Tags are stored with single spaces, in lower case and without "," or ";", so "Cinema " and "cinema" are one tag. */
export function normalizeTag(tag: string): string {
  return tag.replace(/[,;]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** The tags with one more, unless it is blank or already there. */
export function withTag(tags: string[], added: string): string[] {
  const tag = normalizeTag(added)
  return tag && !tags.includes(tag) ? [...tags, tag] : tags
}

/**
 * Whole years from `birthday` to `at` (default: now) - someone's current age, or
 * their age when they died if a deathday is passed in. null when either date is
 * missing or unparseable, or when the result would be nonsense (a birthday in
 * the future, or TMDb having a deathday earlier than the birthday).
 */
export function ageInYears(
  birthday: string | null | undefined,
  at?: string | null,
): number | null {
  if (!birthday) return null
  try {
    const from = parseISO(birthday)
    const to = at ? parseISO(at) : new Date()
    if (isNaN(from.getTime()) || isNaN(to.getTime())) return null
    const years = differenceInYears(to, from)
    return years < 0 ? null : years
  } catch {
    return null
  }
}

export function releaseYear(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null
  const year = parseInt(dateStr.slice(0, 4), 10)
  return isNaN(year) ? null : year
}

// Date-only 'YYYY-MM-DD' strings (TMDb release_date, Letterboxd diary, Trakt
// date-only fields) parse to UTC midnight via `new Date(s)`, which shifts the
// calendar day backward in negative-UTC zones. Treat date-only as LOCAL
// midnight so downstream `getFullYear/getMonth/getDay` return the user's day.
export function parseImportDate(value: string | null | undefined): number {
  if (!value) return NaN
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(value + 'T00:00:00').getTime()
  }
  return new Date(value).getTime()
}

export function dayFloor(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

// Epoch ms for a stored/imported date string, or null if absent/unparseable.
// Uses parseImportDate so date-only values stay on the user's local calendar day,
// and guards the many rating-time reads against a NaN silently poisoning a chart
// bucket (NaN.getFullYear() etc).
export function parseDateMs(s: string | null | undefined): number | null {
  if (!s) return null
  const t = parseImportDate(s)
  return Number.isNaN(t) ? null : t
}

// Approximate when an entry's rating happened when no explicit timestamp is
// stored: its most recent watch date, else when it was added. Shared by the Stats
// "Average Rating Over Time" chart and the store's one-time rating-timestamp
// backfill so the two approximations never drift apart.
export function ratingDateProxy(entry: { watchedDate: string | null; addedDate: number }): number {
  return parseDateMs(entry.watchedDate) ?? entry.addedDate
}

/**
 * A picked picture as a data URL of at most 256x256, so a 4 MB photo doesn't end up
 * inside settings.json and every backup. WebP because it keeps transparency.
 */
export async function shrinkAvatar(file: File): Promise<string> {
  const picture = await createImageBitmap(file)
  const scale = Math.min(1, 256 / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  return canvas.toDataURL('image/webp', 0.85)
}

/**
 * Props that make an element act as a button where a real one can't be used, because
 * it holds buttons of its own. Those keep their own clicks and keys.
 */
export function pressable(onPress: () => void) {
  return {
    role: 'button',
    tabIndex: 0,
    onClick: onPress,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      onPress()
    },
  } as const
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** The user's calendar day as "YYYY-MM-DD" (today by default). */
export function dayKey(at: Date | number = Date.now()): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** Local "YYYY-MM-DDTHH:mm:ss" (now by default), the form plays and progress are stored in. */
export function localDT(d: Date = new Date()): string {
  return `${dayKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    watched: 'Watched',
    watchlist: 'Watchlist',
    in_progress: 'In Progress',
    dropped: 'Dropped',
  }
  return map[status] ?? status
}

export function statusColor(status: string): string {
  const map: Record<string, string> = {
    watched: 'text-success',
    watchlist: 'text-info',
    in_progress: 'text-warning',
    dropped: 'text-destructive',
  }
  return map[status] ?? 'text-muted-foreground'
}

export function mediaLabel(type: string): string {
  const map: Record<string, string> = {
    movie: 'Movie',
    tv: 'TV Show',
    anime: 'Anime'
  }
  return map[type] ?? type
}

/** The user's country in two letters: the one from Settings, else the computer's. */
export function countryOf(settings: Pick<AppSettings, 'country'>): string {
  return settings.country || window.electron.app.country || 'US'
}

const COUNTRY_NAMES = new Intl.DisplayNames(['en'], { type: 'region' })

/** "GB" -> "United Kingdom" */
export function countryName(code: string): string {
  return COUNTRY_NAMES.of(code) ?? code
}

/** Every TMDb movie and TV genre, by id. */
export const GENRE_NAMES: Record<number, string> = {
  28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime',
  99: 'Documentary', 18: 'Drama', 10751: 'Family', 14: 'Fantasy', 36: 'History',
  27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi',
  10770: 'TV Movie', 53: 'Thriller', 10752: 'War', 37: 'Western',
  10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality',
  10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics'
}
