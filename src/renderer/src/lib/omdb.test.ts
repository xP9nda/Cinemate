import { beforeEach, expect, it, vi } from 'vitest'
import { setCache } from './db'
import { getScores, isOmdbKeyAccepted, parseScores } from './omdb'
import { TTL } from './tmdb'

vi.mock('./db')

const film: Parameters<typeof parseScores>[0] = {
  Response: 'True',
  imdbVotes: '2,500,000',
  Ratings: [
    { Source: 'Internet Movie Database', Value: '8.8/10' },
    { Source: 'Rotten Tomatoes', Value: '87%' },
    { Source: 'Metacritic', Value: '74/100' },
  ],
}
const filmScores = { imdb: '8.8', imdbVotes: 2500000, rottenTomatoes: '87%', metacritic: '74' }
const no = (Error: string) => ({ Response: 'False', Error }) as const

const fetch = vi.fn()
const answers = (body: unknown): void => { fetch.mockResolvedValueOnce({ json: async () => body }) }
const isOffline = (): void => { fetch.mockRejectedValueOnce(new TypeError('Failed to fetch')) }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetch)
})

it('reads the score of each site and leaves out what is not known', () => {
  expect(parseScores(film)).toEqual(filmScores)
  expect(parseScores({ Response: 'True', imdbVotes: 'N/A', Ratings: [{ Source: 'Metacritic', Value: 'N/A' }] })).toEqual({})
  expect(parseScores({ Response: 'True', imdbVotes: '12', Ratings: [{ Source: 'Internet Movie Database', Value: '9.0/10' }] }))
    .toEqual({ imdb: '9.0', imdbVotes: 12 })
  expect(parseScores(no('Error getting data.'))).toEqual({})
  expect(parseScores(no('Incorrect IMDb ID.'))).toEqual({})
  expect(parseScores(no('Something went wrong.'))).toBeNull()
})

it('keeps what it learns about a title but no failure, and gives a used up key an hour of rest', async () => {
  answers(film)
  expect(await getScores('KEY', 'tt1')).toEqual(filmScores)
  answers(no('Error getting data.'))
  expect(await getScores('KEY', 'tt2')).toEqual({})
  isOffline()
  expect(await getScores('KEY', 'tt3')).toBeNull()
  answers(no('Request limit reached!'))
  expect(await getScores('KEY', 'tt4')).toBeNull()
  expect(await getScores('KEY', 'tt5')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(vi.mocked(setCache).mock.calls).toEqual([['omdb:tt1', filmScores, TTL.detail], ['omdb:tt2', {}, TTL.detail]])

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61 * 60 * 1000 })
  answers(film)
  expect(await getScores('KEY', 'tt5')).toEqual(filmScores)
  vi.useRealTimers()
})

it('turns down only a key that OMDb calls invalid', async () => {
  answers(no('Invalid API key!'))
  expect(await isOmdbKeyAccepted('KEY')).toBe(false)
  answers(no('Request limit reached!'))
  expect(await isOmdbKeyAccepted('KEY')).toBe(true)
  isOffline()
  expect(await isOmdbKeyAccepted('KEY')).toBe(true)
  answers(film)
  expect(await isOmdbKeyAccepted('KEY')).toBe(true)
})
