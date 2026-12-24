import { GENRE_NAMES } from './utils'
import type { StreamingService } from './tmdb'

export type MediaFilter = 'all' | 'movie' | 'tv' | 'anime'

export const SORT_OPTIONS = [
  { value: 'popularity', label: 'Most Popular' },
  { value: 'vote_average', label: 'Highest Rated' },
  { value: 'newest', label: 'Newest' }
] as const

const currentDecade = Math.floor(new Date().getFullYear() / 10) * 10
export const DECADES = Array.from(
  { length: (currentDecade - 1920) / 10 + 1 },
  (_, i) => currentDecade - i * 10
).concat([-1]) // -1 = pre-1920

export const SCORES = [6, 7, 8]   // out of 10, as at TMDb

export const LENGTHS = ['short', 'medium', 'long'] as const
type Length = typeof LENGTHS[number]
// Where short and medium end, in minutes: of a film, or of one episode of a show.
const LENGTH_LIMITS = { movie: [90, 120], tv: [30, 45] }

// In the order of their English names. TMDb keeps Cantonese apart from the rest of Chinese.
export const LANGUAGES = ['zh|cn', 'da', 'nl', 'en', 'fr', 'de', 'hi', 'it', 'ja', 'ko', 'no', 'pl', 'pt', 'ru', 'es', 'sv', 'th', 'tr']

export interface DiscoverFilters {
  mediaType: MediaFilter
  sortBy: typeof SORT_OPTIONS[number]['value']
  genre: number | null
  decade: number | null
  hideMine: boolean
  minScore: number | null
  length: Length | null
  language: string | null
  service: Pick<StreamingService, 'id' | 'name'> | null
}

/** What "Clear" goes back to. The type and the sort order narrow nothing down, so they stay. */
export const NO_FILTERS = {
  genre: null, decade: null, hideMine: false, minScore: null, length: null, language: null, service: null,
}

export const FILTERS_KEY = 'cinemate-discover-filters'

/** The filters of last time. One that is damaged or no longer offered counts as not set. */
export function readFilters(): DiscoverFilters {
  let saved: Partial<Record<keyof DiscoverFilters, unknown>> = {}
  try { saved = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}') ?? {} } catch { /* damaged */ }
  const pick = <T>(value: unknown, offered: readonly T[]): T | null => offered.includes(value as T) ? value as T : null
  const mediaType = pick<MediaFilter>(saved.mediaType, ['all', 'movie', 'tv', 'anime']) ?? 'all'
  const service = saved.service as DiscoverFilters['service'] | undefined
  return {
    mediaType,
    sortBy: pick(saved.sortBy, SORT_OPTIONS.map((o) => o.value)) ?? 'popularity',
    genre: mediaType === 'movie' || mediaType === 'tv' ? pick(saved.genre, Object.keys(GENRE_NAMES).map(Number)) : null,
    decade: pick(saved.decade, DECADES),
    hideMine: saved.hideMine === true,
    minScore: pick(saved.minScore, SCORES),
    length: pick(saved.length, LENGTHS),
    language: pick(saved.language, LANGUAGES),
    service: typeof service?.id === 'number' && typeof service.name === 'string' ? service : null,
  }
}

export function lengthLabel(length: Length, mediaType: MediaFilter): string {
  if (mediaType === 'all') return { short: 'Short', medium: 'Medium', long: 'Long' }[length]
  const [short, medium] = LENGTH_LIMITS[mediaType === 'movie' ? 'movie' : 'tv']
  return { short: `Up to ${short} min`, medium: `${short} to ${medium} min`, long: `Over ${medium} min` }[length]
}

/** The filters as TMDb wants them, for its list of films or of shows. */
export function discoverParams(type: 'movie' | 'tv', filters: DiscoverFilters, country: string): Record<string, string | number> {
  const { mediaType, sortBy, genre, decade, minScore, length, language, service } = filters
  const date = type === 'movie' ? 'primary_release_date' : 'first_air_date'
  const params: Record<string, string | number> = {
    sort_by: `${sortBy === 'newest' ? date : sortBy}.desc`,
    // A score from a few people says little, but hardly anything in a smaller language gets 500 votes.
    'vote_count.gte': sortBy !== 'vote_average' ? 50 : language && language !== 'en' ? 100 : 500,
  }
  if (mediaType === 'anime') {
    params.with_genres = 16
    params.with_origin_country = 'JP'
  } else if (genre) {
    params.with_genres = genre
  }
  if (decade === -1) {
    params[`${date}.lte`] = '1919-12-31'
  } else if (decade) {
    params[`${date}.gte`] = `${decade}-01-01`
    params[`${date}.lte`] = `${decade + 9}-12-31`
  }
  if (minScore) params['vote_average.gte'] = minScore
  if (length) {
    const [short, medium] = LENGTH_LIMITS[type]
    // From 1, because 0 means that TMDb doesn't know the length.
    params['with_runtime.gte'] = { short: 1, medium: short + 1, long: medium + 1 }[length]
    if (length !== 'long') params['with_runtime.lte'] = length === 'short' ? short : medium
  }
  if (language) params.with_original_language = language
  if (service) {
    params.with_watch_providers = service.id
    params.watch_region = country
    params.with_watch_monetization_types = 'flatrate|free|ads'
  }
  return params
}
