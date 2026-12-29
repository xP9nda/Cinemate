import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { LibraryEntry, TMDbMovie } from '../types'
import { buildLibEntry } from './mediaActions'
import { comingUp, groupByDay, inRange, nextEpisode, nextRelease, RANGES, type Coming, type Known } from './upcoming'

vi.mock('./db')

// The evening of December 29 in Los Angeles, when it is the 30th in UTC already.
beforeAll(() => {
  process.env.TZ = 'America/Los_Angeles'
  vi.useFakeTimers({ now: new Date(2026, 11, 29, 20) })
})
afterAll(() => { vi.useRealTimers() })

const show = (status: string, air_date?: string) => nextEpisode({
  status, next_episode_to_air: air_date ? { air_date, season_number: 2, episode_number: 5, name: 'Episode 5' } as never : null,
})
const film = (releases: Record<number, string>, rest: Partial<TMDbMovie> = {}) => nextRelease({
  status: 'Post Production', release_date: '', ...rest,
  releases: Object.entries(releases).map(([type, day]) => ({
    type: Number(type), release_date: `${day}T00:00:00.000Z`, certification: '',
  })),
})

it('asks TMDb again the sooner, the sooner the answer can change', () => {
  expect(show('Ended').askAgain).toBe('2027-01-28')
  expect(show('Returning Series').askAgain).toBe('2026-12-30')
  expect(show('Returning Series', '2027-03-01').askAgain).toBe('2026-12-30')
  expect(show('Returning Series', '2026-12-28').askAgain).toBe('2026-12-29')   // it still has to move on
  expect(film({ 3: '2027-01-20' }).askAgain).toBe('2026-12-30')
  expect(film({ 3: '2027-06-20' }).askAgain).toBe('2027-01-05')
  expect(film({}).askAgain).toBe('2027-01-05')
  expect(film({ 3: '2026-12-28' }).askAgain).toBe('2027-01-28')
})

it('takes the first date a film really comes out in the country', () => {
  expect(film({ 1: '2026-10-01', 2: '2026-12-11', 3: '2027-01-15', 4: '2027-03-01' })).toMatchObject({ day: '2027-01-15', release: 'In cinemas' })
  expect(film({ 4: '2026-12-29', 5: '2027-03-01' })).toMatchObject({ day: '2026-12-29', release: 'Digital release' })
  expect(film({ 2: '2027-01-15' })).toMatchObject({ day: '2027-01-15', release: 'In some cinemas' })
  expect(film({ 1: '2026-10-01' }, { release_date: '2027-02-01' })).toMatchObject({ day: '2027-02-01', release: 'Comes out' })
  expect(film({ 3: '2026-12-28', 5: '2027-03-01' }).day).toBeUndefined()
})

it('knows a date that only stands for a year', () => {
  expect(film({ 3: '2027-12-31' }, { status: 'In Production' }).day).toBe('')
  expect(film({ 3: '2027-01-01' }, { status: 'Released' }).day).toBe('2027-01-01')
  expect(film({}, { status: 'Released' }).day).toBeUndefined()
})

it('groups what is still to come by the local day', () => {
  const library: Record<string, LibraryEntry> = {}
  const known: Known = {}
  const add = (title: string, mediaType: LibraryEntry['mediaType'], status: LibraryEntry['status'], day?: string): void => {
    const entry = buildLibEntry(Object.keys(library).length, mediaType, title, null, null, null, status)
    library[entry.id] = entry
    known[entry.id] = { askAgain: '', day, episode: mediaType === 'movie' ? undefined : '2:5' }
  }
  add('no date', 'movie', 'watchlist', '')
  add('new year', 'anime', 'watchlist', '2027-01-01')
  add('soon', 'movie', 'watchlist', '2026-12-31')
  add('b', 'tv', 'watched', '2026-12-30')
  add('a', 'tv', 'in_progress', '2026-12-30')
  add('tonight', 'tv', 'in_progress', '2026-12-29')
  add('dropped', 'tv', 'dropped', '2026-12-30')
  add('seen', 'movie', 'watched', '2026-12-30')
  add('aired', 'tv', 'in_progress', '2026-12-28')
  add('ended', 'tv', 'watched')
  add('episode seen', 'tv', 'in_progress', '2026-12-29')
  Object.values(library).at(-1)!.tvProgress = { '2:5': { watchedAt: '2026-12-29T19:00:00', rating: null, note: '' } }

  const titles = (items: Coming[]): string[][] =>
    groupByDay(items).map(([heading, group]) => [heading, ...group.map((i) => i.entry.title)])
  const all = comingUp(library, known)
  expect(all.hidden).toEqual([])
  expect(titles(all.shown)).toEqual([
    ['Today', 'tonight'],
    ['Tomorrow', 'a', 'b'],
    ['Thursday, December 31', 'soon'],
    ['Friday, January 1, 2027', 'new year'],
    ['No date yet', 'no date'],
  ])

  for (const e of Object.values(library)) e.hiddenFromComingUp = ['a', 'no date', 'ended', 'aired'].includes(e.title)
  const { shown, hidden } = comingUp(library, known)
  expect(titles(shown).flat()).not.toEqual(expect.arrayContaining(['a']))
  expect(shown).toHaveLength(4)
  expect(titles(hidden)).toEqual([['Tomorrow', 'a'], ['No date yet', 'no date'], ['Nothing announced', 'aired', 'ended']])
})

it('puts a day in the ranges it falls in', () => {
  const ranges = (day?: string): string[] => RANGES.filter((r) => inRange(day, r))
  expect(ranges('2026-12-29')).toEqual(['all', 'week', 'month'])
  expect(ranges('2027-01-04')).toEqual(['all', 'week', 'month'])
  expect(ranges('2027-01-05')).toEqual(['all', 'month'])
  expect(ranges('2027-01-28')).toEqual(['all', 'later'])
  expect(ranges('')).toEqual(['all', 'undated'])
  expect(ranges()).toEqual(['all'])
})
