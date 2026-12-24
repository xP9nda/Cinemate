import { expect, it, vi } from 'vitest'
import type { LibraryEntry, TMDbAggregateCastMember, TMDbCastMember, TMDbCrewMember } from '../types'
import { getCache, setCache } from './db'
import { buildLibEntry } from './mediaActions'
import { addTitles, readPeople, topPeople, usePeople, type PeopleRecord } from './people'
import { useStore } from './store'
import { getTitleCredits, type TitleCredits } from './tmdb'

vi.mock('./db')
vi.mock('./tmdb')

const NOTHING: PeopleRecord = { titles: {}, people: {} }
const person = (id: number) => ({ id, name: `Person ${id}`, profile_path: null })
const film = (cast: Array<[id: number, character: string]>, directors: number[] = []): TitleCredits => ({ credits: {
  cast: cast.map(([id, character]) => ({ ...person(id), character }) as TMDbCastMember),
  crew: directors.map((id) => ({ ...person(id), job: 'Director' }) as TMDbCrewMember),
} })
const show = (cast: Array<[id: number, character: string]>, creators: number[] = []): TitleCredits => ({
  aggregate_credits: { cast: cast.map(([id, character]) => ({ ...person(id), roles: [{ character, episode_count: 1 }] }) as TMDbAggregateCastMember) },
  created_by: creators.map(person),
})
const entry = (id: number, mediaType: 'movie' | 'tv' = 'movie', status: LibraryEntry['status'] = 'watched') =>
  buildLibEntry(id, mediaType, `Title ${id}`, null, null, 2020, status)

it('counts the different titles someone is in, for actors and for directors apart', () => {
  const record = addTitles(NOTHING, new Map([
    ['movie:1', film([[1, 'Twin'], [1, 'Other twin'], [2, 'Friend']], [1])],   // two roles, and the director too
    ['movie:2', film([[1, 'Clerk']], [1])],
    ['movie:3', film([[2, 'Guard']], [3])],
    ['tv:4', show([[1, 'Boss'], [2, 'Clerk']], [3])],
    ['movie:5', film([[2, 'Thief']])],
  ]))
  const titles = [entry(1), entry(2), entry(3), entry(4, 'tv'), entry(5, 'movie', 'dropped')]
  const top = (...args: [LibraryEntry[], 'cast' | 'makers', 'all' | 'movies' | 'tv']) =>
    topPeople(record, ...args).map(({ id, count }) => [id, count])

  expect(top(titles, 'cast', 'all')).toEqual([[1, 3], [2, 3]])
  expect(top(titles, 'makers', 'all')).toEqual([[1, 2], [3, 2]])
  expect(top(titles, 'cast', 'movies')).toEqual([[1, 2], [2, 2]])
  expect(top(titles, 'makers', 'movies')).toEqual([[1, 2]])
  expect(top(titles, 'cast', 'tv')).toEqual([])                    // both are in one show only
  expect(top([titles[1], titles[3]], 'cast', 'all')).toEqual([[1, 2]])   // the titles of a shorter period
})

it('leaves out who plays themselves and the end of a long cast, and names only those in several titles', () => {
  const crowd = Array.from({ length: 20 }, (_, i): [number, string] => [i + 10, 'Extra'])
  const record = addTitles(NOTHING, new Map([
    ['tv:1', show([[1, 'Self - Host'], [2, 'Himself'], [3, 'Selfridge'], ...crowd])],
    ['movie:2', null],
  ]))
  expect(record.titles).toEqual({ 'tv:1': { cast: [3, ...crowd.slice(0, 14).map(([id]) => id)], makers: [] }, 'movie:2': { cast: [], makers: [] } })
  expect(record.people).toEqual({})
  expect(addTitles(record, new Map([['movie:3', film([[3, 'Clerk'], [4, 'Guard']])]])).people).toEqual({ 3: ['Person 3', null] })
})

it('reads only what is missing, keeps it when TMDb goes away, and never asks twice for a title that is gone', async () => {
  vi.useFakeTimers()
  let record: unknown = null
  vi.mocked(getCache).mockImplementation(async () => record as never)
  vi.mocked(setCache).mockImplementation((_, data) => { record = data })
  useStore.setState({ library: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`movie:${i + 1}`, entry(i + 1)])) })
  const asked: number[] = []
  let online = true
  vi.mocked(getTitleCredits).mockImplementation(async (_, id) => {
    if (id > 10 && !online) throw new Error('No connection')
    asked.push(id)
    return id === 1 ? null : film([[7, 'Clerk']])
  })
  const read = async () => { void readPeople(); await vi.runAllTimersAsync() }

  online = false
  await read()
  expect(asked).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  expect(usePeople.getState()).toMatchObject({ reading: false, error: 'No connection' })
  online = true
  await read()
  await read()
  expect(asked.slice(10)).toEqual([11, 12])
  expect(usePeople.getState().error).toBeNull()
  expect(Object.keys((record as PeopleRecord).titles)).toHaveLength(12)
})
