import { expect, it, vi } from 'vitest'
import type { MediaType } from '../types'
import { buildLibEntry } from './mediaActions'
import { inTheWay, matching, pickOne } from './pick'

vi.mock('./db')

const title = (id: number, type: MediaType, genreIds: number[] | undefined, runtime: number | null) =>
  buildLibEntry(id, type, `Title ${id}`, null, null, 2020, 'watchlist', genreIds, runtime)
const list = [
  title(1, 'movie', [18], 120), title(2, 'movie', [35], 121), title(3, 'tv', [35, 18], 45),
  title(4, 'anime', [16], null), title(5, 'movie', undefined, 90),
]
const any = { type: 'all', genre: 'all', time: 'all' }
const ids = (choices: Partial<typeof any>) => matching(list, { ...any, ...choices }).map((e) => e.tmdbId)

it('filters on type, genre and length, where an unknown length only fits any time', () => {
  expect(ids({})).toEqual([1, 2, 3, 4, 5])
  expect(ids({ type: 'movie' })).toEqual([1, 2, 5])
  expect(ids({ genre: '18' })).toEqual([1, 3])
  expect(ids({ time: '120' })).toEqual([1, 3, 5])
  expect(ids({ type: 'movie', genre: '35', time: '120' })).toEqual([])
})

it('names the choices that keep everything out', () => {
  expect(inTheWay(list, { type: 'movie', genre: '35', time: '120' })).toEqual(['type', 'genre', 'time'])
  expect(inTheWay(list, { type: 'anime', genre: 'all', time: '45' })).toEqual(['type', 'time'])
  expect(inTheWay(list, { type: 'anime', genre: '18', time: '45' })).toEqual(['type'])
  expect(inTheWay(list, { type: 'anime', genre: '99', time: '45' })).toEqual([])
})

it('never picks the same title twice in a row, unless it is the only one', () => {
  for (let i = 0, last = pickOne(list); i < 100; i++) {
    const next = pickOne(list, last)
    expect(next).not.toBe(last)
    last = next
  }
  expect(pickOne([list[0]], list[0])).toBe(list[0])
  expect(pickOne([])).toBeUndefined()
})
