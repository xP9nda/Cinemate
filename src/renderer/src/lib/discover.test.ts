import { afterEach, expect, it, vi } from 'vitest'
import { NO_FILTERS, discoverParams, readFilters, type DiscoverFilters } from './discover'

afterEach(() => { vi.unstubAllGlobals() })

const none: DiscoverFilters = { ...NO_FILTERS, mediaType: 'all', sortBy: 'popularity' }
const all: DiscoverFilters = {
  mediaType: 'tv', sortBy: 'newest', genre: 18, decade: 1990, hideMine: true, minScore: 7,
  length: 'medium', language: 'zh|cn', service: { id: 8, name: 'Netflix' },
}
const saved = (text: string | null): DiscoverFilters => {
  vi.stubGlobal('localStorage', { getItem: () => text })
  return readFilters()
}

it('asks TMDb for what the filters say, in the words of its film or show list', () => {
  expect(discoverParams('movie', none, 'NL')).toEqual({ sort_by: 'popularity.desc', 'vote_count.gte': 50 })
  expect(discoverParams('tv', all, 'NL')).toEqual({
    sort_by: 'first_air_date.desc', 'vote_count.gte': 50, with_genres: 18,
    'first_air_date.gte': '1990-01-01', 'first_air_date.lte': '1999-12-31',
    'vote_average.gte': 7, 'with_runtime.gte': 31, 'with_runtime.lte': 45, with_original_language: 'zh|cn',
    with_watch_providers: 8, watch_region: 'NL', with_watch_monetization_types: 'flatrate|free|ads',
  })
  expect(discoverParams('tv', { ...none, mediaType: 'anime', decade: -1 }, 'NL')).toMatchObject({
    with_genres: 16, with_origin_country: 'JP', 'first_air_date.lte': '1919-12-31',
  })
})

it('measures a length per film or per episode, and leaves unknown lengths out', () => {
  expect(discoverParams('movie', { ...none, length: 'short' }, 'NL')).toMatchObject({ 'with_runtime.gte': 1, 'with_runtime.lte': 90 })
  expect(discoverParams('tv', { ...none, length: 'short' }, 'NL')).toMatchObject({ 'with_runtime.gte': 1, 'with_runtime.lte': 30 })
  const long = discoverParams('movie', { ...none, length: 'long' }, 'NL')
  expect(long['with_runtime.gte']).toBe(121)
  expect(long).not.toHaveProperty(['with_runtime.lte'])
})

it('wants many votes for the highest rated, fewer in a smaller language', () => {
  const votes = (language: string | null) => discoverParams('movie', { ...none, sortBy: 'vote_average', language }, 'NL')['vote_count.gte']
  expect([votes(null), votes('en'), votes('da')]).toEqual([500, 500, 100])
})

it('reads the filters of last time, and drops what is damaged or not offered', () => {
  expect(saved(JSON.stringify(all))).toEqual(all)
  for (const nothing of [null, 'null', '{', '[]', '7']) expect(saved(nothing)).toEqual(none)
  expect(saved(JSON.stringify({
    mediaType: 'radio', sortBy: 'size', genre: 1, decade: 1995, hideMine: 'yes', minScore: 9, length: 'huge', language: 'xx', service: { id: '8' },
  }))).toEqual(none)
  // Genres are only offered for films and for shows, and one bad value doesn't cost the others.
  expect(saved(JSON.stringify({ ...all, mediaType: 'anime', minScore: 9 }))).toEqual({ ...all, mediaType: 'anime', genre: null, minScore: null })
})
