import { expect, it } from 'vitest'
import type { LibraryEntry, ListRule, ListRules, WatchHistoryEntry } from '../types'
import { computeRuleItemIds, evaluateRule } from './rulesEngine'
import { parseImportDate } from './utils'

const entry = (patch: Partial<LibraryEntry>): LibraryEntry => ({
  id: 'tv:1', mediaType: 'tv', tmdbId: 1, title: 'Show', posterPath: null, backdropPath: null, releaseYear: 2020,
  status: 'watched', userRating: null, review: '', watchedDate: null, addedDate: 0, tvProgress: null, seasonRatings: {},
  ...patch,
})
const rules = (scope: ListRules['scope'], ...list: Array<Omit<ListRule, 'id'>>): ListRules =>
  ({ enabled: true, combinator: 'all', scope, rules: list.map((r, i) => ({ id: String(i), ...r })) })
const play = (mediaId: string, episodeKey: string | undefined, at: string): WatchHistoryEntry =>
  ({ id: `${mediaId}${episodeKey}${at}`, mediaId, episodeKey, watchedAt: Date.parse(at), watchedAtDT: at, note: '' })

it('puts a watch in the year of its local day, also around New Year', () => {
  for (const watchedDate of [
    '2024-12-31T23:30:00.000Z', '2025-01-01T00:30:00.000Z', '2024-12-31T12:00', '2025-01-01T00:00:00',
    '2024-06-15T12:00:00.000Z', '2024-06-15', '2024-01-01', '2024-12-31',
  ]) {
    const year = new Date(parseImportDate(watchedDate)).getFullYear()
    const rule: ListRule = { id: 'r', field: 'watchedYear', operator: 'equals', value: year }
    expect(evaluateRule(entry({ watchedDate }), [], rule), watchedDate).toBe(true)
    expect(evaluateRule(entry({ watchedDate }), [], { ...rule, value: year + 1 }), watchedDate).toBe(false)
  }
})

it('lists logged episodes only, each judged by its own rating and plays', () => {
  const progress = { watchedAt: '2026-01-01T20:00:00', note: '', rating: null }
  const library = { 'tv:1': entry({ userRating: 10, tvProgress: {
    '1:1': { ...progress, rating: 9 },
    '1:2': { ...progress, rating: 6 },
    '1:3': { watchedAt: null, note: '', rating: null, runtime: 40 },
  } }) }
  const history = [play('tv:1', '1:1', '2026-01-01T20:00:00'), play('tv:1', '1:1', '2026-02-01T20:00:00'), play('tv:1', '1:4', '2026-02-01T21:00:00')]
  const episodes = { movies: false, shows: false, episodes: true }
  const ids = (...list: Array<Omit<ListRule, 'id'>>): string[] => computeRuleItemIds(library, history, rules(episodes, ...list))
  expect(ids({ field: 'mediaType', operator: 'equals', value: 'tv' })).toEqual(['tv:1::1:1', 'tv:1::1:2', 'tv:1::1:4'])
  expect(ids({ field: 'userRating', operator: 'gte', value: 8 })).toEqual(['tv:1::1:1'])
  expect(ids({ field: 'playCount', operator: 'gte', value: 2 })).toEqual(['tv:1::1:1'])
})

it('matches nothing while a rule has no value yet', () => {
  const library = { 'tv:1': entry({}) }
  for (const operator of ['equals', 'not_equals', 'in', 'not_in'] as const) {
    for (const field of ['status', 'mediaType', 'genreId'] as const) {
      expect(computeRuleItemIds(library, [], rules(undefined, { field, operator })), `${field} ${operator}`).toEqual([])
    }
  }
})
