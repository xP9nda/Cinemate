import { deleteCacheEntry, getCache, setCache } from './db'
import { TTL } from './tmdb'

/** What other sites think of a title, each in its own scale. A site without a score is left out. */
export interface SiteScores {
  imdb?: string             // "8.8", out of 10
  imdbVotes?: number
  rottenTomatoes?: string   // "87%"
  metacritic?: string       // "74", out of 100
}

interface Answer {
  Response?: 'True' | 'False'
  Error?: string
  Ratings?: Array<{ Source: string; Value: string }>
  imdbVotes?: string
}

const PAUSE_MS = 60 * 60 * 1000
let pausedUntil = 0

const cacheKeyFor = (imdbId: string): string => `omdb:${imdbId}`

async function ask(key: string, imdbId: string): Promise<Answer> {
  const query = new URLSearchParams({ apikey: key, i: imdbId })
  const res = await fetch(`https://www.omdbapi.com/?${query}`, {
    cache: 'no-store',   // the browser's own cache would keep the address, and the key is in it
    signal: AbortSignal.timeout(10_000),
  })
  return res.json()   // a refused request says why in the same form
}

/** The scores in OMDb's answer, or null when it is about the request instead of the title. */
export function parseScores(answer: Answer): SiteScores | null {
  if (answer.Response !== 'True') {
    // Its ways of saying that it doesn't have this title.
    return /error getting data|incorrect imdb id|not found/i.test(answer.Error ?? '') ? {} : null
  }
  // "8.8/10", "87%" and "74/100", or "N/A"
  const scoreOf = (site: string): string | undefined =>
    answer.Ratings?.find((r) => r.Source === site)?.Value.match(/^[\d.]+%?/)?.[0]
  return {
    imdb: scoreOf('Internet Movie Database'),
    imdbVotes: Number(answer.imdbVotes?.replace(/,/g, '')) || undefined,
    rottenTomatoes: scoreOf('Rotten Tomatoes'),
    metacritic: scoreOf('Metacritic'),
  }
}

/** The scores of a title, or null when OMDb can't tell right now. Never throws, so the key can't end up in a message. */
export async function getScores(key: string, imdbId: string): Promise<SiteScores | null> {
  const cached = await getCache<SiteScores>(cacheKeyFor(imdbId))
  if (cached) return cached
  if (Date.now() < pausedUntil) return null
  try {
    const answer = await ask(key, imdbId)
    const scores = parseScores(answer)
    if (scores) setCache(cacheKeyFor(imdbId), scores, TTL.detail)
    // Today's requests are used up (a free key has 1000), or the key was withdrawn.
    else if (/limit reached|invalid api key/i.test(answer.Error ?? '')) pausedUntil = Date.now() + PAUSE_MS
    return scores
  } catch {
    return null
  }
}

export const forgetScores = (imdbId: string): Promise<void> => deleteCacheEntry(cacheKeyFor(imdbId))

/**
 * Whether OMDb accepts this key. Only a clear rejection counts as a no: being offline
 * or out of requests for today must not stop anyone from saving a key.
 */
export async function isOmdbKeyAccepted(key: string): Promise<boolean> {
  pausedUntil = 0   // it may be another key, or the same one now activated
  const answer = await ask(key, 'tt3896198').catch(() => null)
  return !/invalid api key/i.test(answer?.Error ?? '')
}
