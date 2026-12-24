import { expect, it, vi } from 'vitest'
import type { LibraryEntry, TMDbSeason, TMDbTV, WatchHistoryEntry } from '../types'
import { buildLibEntry } from './mediaActions'
import { isSeen, playMinutes, showRuntime, watchedEpisodeCount, watchedOf } from './mediaStats'
import { episodesSeen } from './plays'

vi.mock('./db')

const season = (season_number: number, runtimes: Array<number | null>): TMDbSeason => ({
  season_number,
  episodes: runtimes.map((runtime, i) => ({ season_number, episode_number: i + 1, runtime, name: '', air_date: null })),
} as unknown as TMDbSeason)
const tv = { number_of_episodes: 10, episode_run_time: [30] } as TMDbTV
const watched = (...keys: string[]) => ({
  tvProgress: Object.fromEntries(keys.map((k) => [k, { watchedAt: '2026-01-01T20:00:00', rating: null, note: '' }])),
})

it("uses each episode's own runtime, and the average where TMDb has none", () => {
  const show = showRuntime(tv, [season(1, [40, 60, null])])
  expect(show).toMatchObject({ average: 50, minutes: 150, episodes: 3 })
  expect(watchedOf(watched('1:1', '1:3'), show)).toEqual({ minutes: 90, episodes: 2 })
})

it('counts a title as seen once it was started, also on the watchlist for another time', () => {
  expect([{ status: 'watched' }, { status: 'in_progress' }, { status: 'watchlist', prevStatus: 'watched' }].every((e) => isSeen(e as LibraryEntry))).toBe(true)
  expect([{ status: 'dropped' }, { status: 'watchlist' }, { status: 'watchlist', prevStatus: 'dropped' }].some((e) => isSeen(e as LibraryEntry))).toBe(false)
})

it('estimates from the show itself while its seasons are missing', () => {
  expect(showRuntime(tv, [])).toMatchObject({ average: 30, minutes: 300, episodes: 10 })
  expect(showRuntime(tv, [], 45).minutes).toBe(450)
})

it('leaves specials out of progress, and never counts more than the show has', () => {
  const show = showRuntime(tv, [season(1, [40, 40])])
  expect(watchedOf(watched('0:1', '1:1'), show)).toEqual({ minutes: 40, episodes: 1 })
  expect(watchedOf(watched('1:1', '1:2', '1:3'), show)).toEqual({ minutes: 80, episodes: 2 })
})

it('counts an episode with only a rating as not watched, and one seen twice once', () => {
  const entry = { ...buildLibEntry(1, 'tv', 'Show', null, null, 2020, 'in_progress'), ...watched('0:1', '1:1') }
  entry.tvProgress['1:2'] = { watchedAt: null as unknown as string, rating: 8 as never, note: '' }
  expect(watchedEpisodeCount(entry)).toBe(2)
  expect(watchedEpisodeCount(entry, true)).toBe(1)
  const plays = ['1:1', '1:1', '1:2', undefined].map((episodeKey) => ({ mediaId: 'tv:1', episodeKey }) as WatchHistoryEntry)
  expect(episodesSeen(plays)).toBe(2)
})

it("takes a play's minutes from the episode, else from the show", () => {
  const entry = { ...buildLibEntry(1, 'tv', 'Show', null, null, 2020, 'in_progress', [], 45), ...watched('1:1', '1:2') }
  entry.tvProgress['1:1'] = { ...entry.tvProgress['1:1'], runtime: 62 } as never
  expect([playMinutes(entry, '1:1'), playMinutes(entry, '1:2'), playMinutes(undefined, '1:1')]).toEqual([62, 45, 0])
})
