import { getCache, setCache } from './db'
import { inReleaseOrder } from './releases'
import { mapLimit } from './utils'
import type {
  TMDbMovie, TMDbTV, TMDbSeason, TMDbSearchResult, TMDbRelease, TMDbWatch,
  TMDbSeries, TMDbGenre, TMDbPerson, TMDbPersonDetails, TMDbProvider
} from '../types'

const BASE = 'https://api.themoviedb.org/3'
export const TTL = {
  search: 1 * 60 * 60 * 1000,
  detail: 7 * 24 * 60 * 60 * 1000,
  genres: 30 * 24 * 60 * 60 * 1000,
}

export function setTTL(cfg: { search: number; detail: number; genres: number }): void {
  TTL.search = cfg.search * 60 * 60 * 1000
  TTL.detail = cfg.detail * 24 * 60 * 60 * 1000
  TTL.genres = cfg.genres * 24 * 60 * 60 * 1000
}

// Token bucket rate limiting. TMDb allows roughly 40 requests a second; a bucket of
// 20 stays under that even when a full bucket and its refill land back to back.
const MAX_TOKENS = 20
const REFILL_RATE = 1000 // ms per refill cycle
let tokens = MAX_TOKENS
let lastRefill = performance.now()   // unlike the time of day, this never goes back
const requestQueue: Array<() => void> = []
let draining = false

function refillTokens(): void {
  const elapsed = performance.now() - lastRefill
  if (elapsed >= REFILL_RATE) {
    const cycles = Math.floor(elapsed / REFILL_RATE)
    tokens = Math.min(MAX_TOKENS, tokens + cycles * MAX_TOKENS)
    // Advance lastRefill by exactly the cycles consumed; keep the leftover
    // fractional time so it counts toward the next cycle.
    lastRefill += cycles * REFILL_RATE
  }
}

function drainQueue(): void {
  if (draining) return
  draining = true
  const tick = () => {
    refillTokens()
    while (requestQueue.length > 0 && tokens > 0) {
      tokens--
      const next = requestQueue.shift()!
      next()
    }
    if (requestQueue.length > 0) {
      setTimeout(tick, 100)
    } else {
      draining = false
    }
  }
  tick()
}

function acquireToken(): Promise<void> {
  return new Promise((resolve) => {
    refillTokens()
    if (tokens > 0) {
      tokens--
      resolve()
    } else {
      requestQueue.push(resolve)
      drainQueue()
    }
  })
}

let _apiKey: string | null = null

export function setApiKey(key: string | null): void {
  _apiKey = key
}

let country = 'US'

export function setCountry(code: string): void {
  country = code
}

export class TMDbError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'TMDbError'
  }
}

type Params = Record<string, string | number>

const cacheKeyFor = (path: string, params: Params): string => `tmdb:${path}:${JSON.stringify(params)}`

// Requests under way, so two parts of the app asking for the same thing at the
// same moment (a page and its background stats) share one answer.
const inFlight = new Map<string, Promise<unknown>>()

/** `convert` turns TMDb's answer into what is kept and returned. */
function apiFetch<T>(path: string, params: Params = {}, ttl?: number, convert?: (answer: never) => T): Promise<T> {
  const cacheKey = cacheKeyFor(path, params)
  let request = inFlight.get(cacheKey) as Promise<T> | undefined
  if (!request) {
    request = fetchFresh<T>(cacheKey, path, params, ttl, convert).finally(() => inFlight.delete(cacheKey))
    inFlight.set(cacheKey, request)
  }
  return request
}

/** Resolves once the requests under way are answered, with the ones that follow from them. */
export async function requestsDone(): Promise<void> {
  // shortcut: 3 rounds, for a season, its show and the next season; more when a page asks for more in a row
  for (let round = 0; round < 3; round++) await Promise.allSettled(inFlight.values())
}

async function fetchFresh<T>(cacheKey: string, path: string, params: Params, ttl?: number, convert?: (answer: never) => T): Promise<T> {
  if (!_apiKey) throw new TMDbError(401, 'No API key configured. Please add your TMDb API key in Settings.')

  if (ttl) {
    const cached = await getCache<T>(cacheKey)
    if (cached) return cached
  }

  await acquireToken()

  const url = new URL(`${BASE}${path}`)
  url.searchParams.set('api_key', _apiKey)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))

  const MAX_RETRIES = 3
  let attempt = 0
  let lastErr = new TMDbError(503, "TMDb can't be reached. Check your internet connection and try again.")
  while (attempt < MAX_RETRIES) {
    let res: Response
    try {
      res = await fetch(url.toString())
    } catch {
      // Network failure - backoff and retry
      attempt++
      if (attempt >= MAX_RETRIES) break
      await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)))
      continue
    }
    if (res.status === 429) {
      lastErr = new TMDbError(429, 'TMDb is limiting requests right now. Try again in a minute.')
      attempt++
      if (attempt >= MAX_RETRIES) break
      const retryAfter = Number(res.headers.get('Retry-After') || 10)
      await new Promise((r) => setTimeout(r, retryAfter * 1000))
      continue
    }
    if (res.status >= 500 && res.status < 600) {
      // Transient server error - retry with backoff
      lastErr = new TMDbError(res.status, `TMDb server error ${res.status}`)
      attempt++
      if (attempt >= MAX_RETRIES) break
      await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)))
      continue
    }
    if (!res.ok) {
      // 4xx - surface a generic message; never leak the URL/key.
      const msg = res.status === 401 ? 'Invalid TMDb API key.'
        : res.status === 404 ? 'Not found.'
        : `TMDb error ${res.status}`
      throw new TMDbError(res.status, msg)
    }
    try {
      const answer = await res.json()
      const data: T = convert ? convert(answer as never) : answer
      if (ttl) setCache(cacheKey, data, ttl)
      return data
    } catch {
      throw new TMDbError(res.status, 'TMDb sent an answer that could not be read. Try again.')
    }
  }
  throw lastErr
}

/**
 * Whether TMDb accepts this key. Only a clear rejection counts as a no: being
 * offline must not stop anyone from saving a key.
 */
export async function isApiKeyAccepted(key: string): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/authentication?api_key=${encodeURIComponent(key)}`)
    return res.status !== 401
  } catch {
    return true
  }
}

// Search
export async function searchMulti(query: string, page = 1): Promise<{ results: TMDbSearchResult[]; total_pages: number; total_results: number }> {
  return apiFetch('/search/multi', { query, page, include_adult: 'false' }, TTL.search)
}

export async function searchMovies(query: string, page = 1): Promise<{ results: TMDbSearchResult[]; total_pages: number }> {
  return apiFetch('/search/movie', { query, page }, TTL.search)
}

export async function searchTV(query: string, page = 1): Promise<{ results: TMDbSearchResult[]; total_pages: number }> {
  return apiFetch('/search/tv', { query, page }, TTL.search)
}

export async function searchPeople(query: string, page = 1): Promise<{ results: TMDbPerson[]; total_pages: number }> {
  return apiFetch('/search/person', { query, page }, TTL.search)
}

// Details
// TMDb ignores `country`; it is here so that another country means another cache key.
const movieExtras = (): Params => ({ append_to_response: 'credits,videos,recommendations,external_ids,release_dates,watch/providers', country })
const tvExtras = (): Params => ({ append_to_response: 'credits,videos,recommendations,aggregate_credits,external_ids,content_ratings,watch/providers', country })

interface EveryCountry {
  'watch/providers'?: { results: Record<string, TMDbWatch> }
  release_dates?: { results: Array<{ iso_3166_1: string; release_dates: TMDbRelease[] }> }   // films
  content_ratings?: { results: Array<{ iso_3166_1: string; rating: string }> }               // shows
}

/**
 * TMDb sends the streaming services, release dates and age ratings of every country
 * there is, a quarter of the whole answer. Keep the user's.
 */
export function forCountry<T>({ 'watch/providers': watch, release_dates, content_ratings, ...title }: EveryCountry): T {
  const releasesIn = (code: string): TMDbRelease[] =>
    release_dates?.results.find((r) => r.iso_3166_1 === code)?.release_dates ?? []
  // "NR" is TMDb for "no rating information".
  const ratingIn = (code: string): string | undefined => [
    content_ratings?.results.find((r) => r.iso_3166_1 === code)?.rating,
    ...releasesIn(code).map((r) => r.certification),
  ].find((rating) => rating && rating !== 'NR')
  const rated = [country, 'US'].find(ratingIn)
  return {
    ...title,
    watch: watch?.results[country] ?? null,
    age_rating: rated ? { value: ratingIn(rated), country: rated } : null,
    ...(release_dates && { releases: releasesIn(country) }),
  } as T
}

export async function getMovie(id: number): Promise<TMDbMovie> {
  return apiFetch<TMDbMovie>(`/movie/${id}`, movieExtras(), TTL.detail, forCountry)
}

export async function getTV(id: number): Promise<TMDbTV> {
  return apiFetch<TMDbTV>(`/tv/${id}`, tvExtras(), TTL.detail, forCountry)
}

export async function getSeason(tvId: number, seasonNumber: number): Promise<TMDbSeason> {
  return apiFetch(`/tv/${tvId}/season/${seasonNumber}`, {}, TTL.detail)
}

/**
 * Every regular season of a show with its episodes; specials (season 0) are left
 * out because they never count toward finishing a show. A season TMDb lists but has
 * no page for is skipped. Any other failure throws, so a dropped connection can't
 * make a show look shorter than it is.
 */
export async function getRegularSeasons(tv: Pick<TMDbTV, 'id' | 'seasons'>): Promise<TMDbSeason[]> {
  const numbers = (tv.seasons ?? []).map((s) => s.season_number).filter((n) => n > 0)
  // Limited so a 30-season show doesn't starve every other request.
  const seasons = await mapLimit(numbers, 4, (n) => getSeason(tv.id, n).catch((err) => {
    if (err instanceof TMDbError && err.status === 404) return null
    throw err
  }))
  return seasons.filter((s): s is TMDbSeason => s != null)
}

/** A film series with its films in the order they came out. */
export async function getSeries(id: number): Promise<TMDbSeries> {
  return apiFetch(`/collection/${id}`, {}, TTL.detail,
    ({ name, parts }: TMDbSeries) => ({ name, parts: inReleaseOrder(parts) }))
}

export async function getPerson(id: number): Promise<TMDbPersonDetails> {
  return apiFetch(`/person/${id}`, { append_to_response: 'movie_credits,tv_credits,external_ids' }, TTL.detail)
}

// Trending & Discovery
export async function getTrending(type: 'movie' | 'tv' | 'all' = 'all', window: 'day' | 'week' = 'week'): Promise<{ results: TMDbSearchResult[] }> {
  return apiFetch(`/trending/${type}/${window}`, {}, TTL.search)
}

/** What TMDb recommends to people who liked this title. Without the descriptions, as every start reads all of these. */
export async function getRecommendations(type: 'movie' | 'tv', id: number): Promise<TMDbSearchResult[]> {
  return apiFetch(`/${type}/${id}/recommendations`, {}, TTL.detail,
    ({ results }: { results: Array<TMDbSearchResult & { overview: string }> }) => results.map(({ overview: _, ...item }) => item))
}

export async function discoverMovies(params: Record<string, string | number>, page = 1): Promise<{ results: TMDbSearchResult[]; total_pages: number }> {
  return apiFetch('/discover/movie', { ...params, page }, TTL.search)
}

export async function discoverTV(params: Record<string, string | number>, page = 1): Promise<{ results: TMDbSearchResult[]; total_pages: number }> {
  return apiFetch('/discover/tv', { ...params, page }, TTL.search)
}

// Genres
export async function getMovieGenres(): Promise<{ genres: TMDbGenre[] }> {
  return apiFetch('/genre/movie/list', {}, TTL.genres)
}

export async function getTVGenres(): Promise<{ genres: TMDbGenre[] }> {
  return apiFetch('/genre/tv/list', {}, TTL.genres)
}

/** The countries TMDb has streaming services for, as two-letter codes. */
export async function getCountries(): Promise<string[]> {
  return apiFetch('/watch/providers/regions', {}, TTL.genres,
    (answer: { results: Array<{ iso_3166_1: string }> }) => answer.results.map((r) => r.iso_3166_1))
}

// Streaming services
export interface StreamingService { id: number; name: string; rank: number }

// These only rent and sell. Asked what streams on one of them, TMDb answers with what
// can be rented there and streams anywhere.
// shortcut: found in the offers of 400 titles in every country, add a shop when one turns up in the list
const SHOPS = new Set([
  2, 3, 7, 10, 20, 35, 40, 58, 60, 61, 71, 130, 133, 140, 178, 192, 331, 423, 426, 436, 622, 697,
  1856, 1993, 2102, 2209, 2286, 2307, 2601, 2671, 2784,
])
// The same service once more, as an extra inside another one. Half of TMDb's list.
const ADD_ON = /(amazon|apple tv|roku premium) channel\s*$/i

/** The streaming services in a country, most used first. */
export async function getStreamingServices(type: 'all' | 'movie' | 'tv', region: string): Promise<StreamingService[]> {
  if (type === 'all') {
    const lists = await Promise.all([getStreamingServices('movie', region), getStreamingServices('tv', region)])
    return [...new Map(lists.flat().map((s) => [s.id, s])).values()].sort((a, b) => a.rank - b.rank)
  }
  type Answer = { results: Array<TMDbProvider & { display_priorities: Record<string, number> }> }
  return apiFetch(`/watch/providers/${type}`, { watch_region: region }, TTL.genres, ({ results }: Answer) => results
    .filter((p) => !SHOPS.has(p.provider_id) && !ADD_ON.test(p.provider_name))
    .map((p) => ({ id: p.provider_id, name: p.provider_name.trim(), rank: p.display_priorities[region] }))
    .sort((a, b) => a.rank - b.rank))
}

// Import helpers - lightweight fetches (no heavy append_to_response)
export interface MovieBasic {
  id: number; title: string; poster_path: string | null; backdrop_path: string | null
  release_date: string; genres: Array<{ id: number; name: string }>; runtime: number | null
}
export interface TVBasic {
  id: number; name: string; poster_path: string | null; backdrop_path: string | null
  first_air_date: string; genres: Array<{ id: number; name: string }>; episode_run_time: number[]
  origin_country?: string[]
}

// The full record a detail page caches holds everything these need, and both live
// in the same cache file, so use it when it's there instead of replacing it.
export async function getMovieBasic(id: number): Promise<MovieBasic> {
  const full = await getCache<TMDbMovie>(cacheKeyFor(`/movie/${id}`, movieExtras()))
  return full ?? apiFetch(`/movie/${id}`, {}, TTL.detail)
}

export async function getTVBasic(id: number): Promise<TVBasic> {
  const full = await getCache<TVBasic>(cacheKeyFor(`/tv/${id}`, tvExtras()))
  return full ?? apiFetch(`/tv/${id}`, {}, TTL.detail)
}

export type TitleCredits = Pick<TMDbMovie, 'credits'> & Pick<TMDbTV, 'aggregate_credits' | 'created_by'>

/**
 * Who made a title and who is in it, or null when TMDb no longer has it. A show's plain
 * credits name only the cast of its latest season. An answer from TMDb isn't cached here:
 * it would replace the full record.
 */
export async function getTitleCredits(type: 'movie' | 'tv', id: number): Promise<TitleCredits | null> {
  const movie = type === 'movie'
  const full = await getCache<TitleCredits>(cacheKeyFor(`/${type}/${id}`, movie ? movieExtras() : tvExtras()))
  return full ?? apiFetch<TitleCredits>(`/${type}/${id}`, { append_to_response: movie ? 'credits' : 'aggregate_credits' })
    .catch((err) => {
      if (err instanceof TMDbError && err.status === 404) return null
      throw err
    })
}

// What is next for a title. Never cached here: in the title's own cache file this
// short answer would replace the full record.
export async function getNextEpisode(id: number): Promise<Pick<TMDbTV, 'status' | 'networks' | 'next_episode_to_air'>> {
  return apiFetch(`/tv/${id}`)
}

export async function getReleases(id: number): Promise<Pick<TMDbMovie, 'status' | 'release_date' | 'releases'>> {
  return apiFetch<TMDbMovie>(`/movie/${id}`, { append_to_response: 'release_dates', country }, undefined, forCountry)
}

export async function searchMoviesWithYear(query: string, year?: number): Promise<{ results: TMDbSearchResult[] }> {
  const params: Record<string, string | number> = { query }
  if (year) params.year = year
  return apiFetch('/search/movie', params, TTL.search)
}

// Anime: TV shows with genre 16 (Animation) from Japan
export function isAnime(show: { genre_ids?: number[]; origin_country?: string[] }): boolean {
  return !!show.genre_ids?.includes(16) && !!show.origin_country?.includes('JP')
}
