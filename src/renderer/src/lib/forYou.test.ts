import { expect, it, vi } from 'vitest'
import type { LibraryEntry, TMDbSearchResult } from '../types'
import { sourcesFor, suggestionsFrom } from './forYou'
import { buildLibEntry } from './mediaActions'
import { entryOf } from './utils'

vi.mock('./db')

const DAY = '2026-01-01'
const film = (id: number, patch: Partial<LibraryEntry> = {}): LibraryEntry =>
  ({ ...buildLibEntry(id, 'movie', `Film ${id}`, null, null, 2020, 'watched'), ...patch })
const result = (id: number, vote_count = 500, media_type = 'movie') => ({ id, vote_count, media_type }) as TMDbSearchResult

it('takes a dozen of the best rated titles: the same ones all day, others the next', () => {
  const rated = Array.from({ length: 60 }, (_, i) => film(i, { userRating: i < 40 ? 9 : 8 }))
  const today = sourcesFor(DAY, rated, '10star')
  expect(today).toHaveLength(12)
  expect(today.every((s) => s.weight === 9)).toBe(true)
  expect(sourcesFor(DAY, [film(99, { userRating: 8 }), ...rated], '10star')).toEqual(today)
  expect(sourcesFor('2026-01-02', rated, '10star')).not.toEqual(today)
})

it('tops up with watched titles when few are rated, but never uses one that was disliked, dropped or not seen', () => {
  const library = [
    film(1), film(2, { userRating: 8 }), film(3, { userRating: 4 }), film(4, { status: 'dropped' }), film(5, { status: 'watchlist' }),
  ]
  const used = (system: '5star' | '10star', entries = library) => sourcesFor(DAY, entries, system).map((s) => [s.entry.tmdbId, s.weight])
  expect(used('10star')).toEqual([[2, 8], [1, 6]])
  expect(used('5star', [film(1, { userRating: 3 }), film(2, { userRating: 3.5 })])).toEqual([[2, 7]])
  expect(used('10star', [])).toEqual([])
})

it('ranks what several titles lead to first, then by rating and place, and says why', () => {
  const row = suggestionsFrom([
    { source: { entry: film(1, { userRating: 9 }), weight: 9 }, items: [result(10), result(11), result(12, 3)] },
    { source: { entry: film(2), weight: 6 }, items: [result(20), result(11)] },
  ])
  expect(row.map((s) => [s.item.id, s.reason])).toEqual([
    [11, 'Because you liked Film 1'],
    [10, 'Because you liked Film 1'],
    [20, 'Because you watched Film 2'],
  ])
})

it('finds a show in the library as a TV show and as anime, and never mistakes it for a film', () => {
  const library = { 'tv:1': film(1), 'anime:2': film(2) }
  expect([1, 2, 3].map((id) => entryOf(library, 'tv', id))).toEqual([library['tv:1'], library['anime:2'], undefined])
  expect(entryOf(library, 'movie', 1)).toBeUndefined()
})
