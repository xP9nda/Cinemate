import { afterAll, expect, it, vi } from 'vitest'
import type { TMDbEpisode, TMDbSearchResult } from '../types'
import { inReleaseOrder, upcomingEpisode, upcomingRelease } from './releases'

process.env.TZ = 'America/New_York'   // where midnight UTC is still the day before
vi.useFakeTimers({ now: new Date(2026, 11, 23, 22) })
afterAll(() => { vi.useRealTimers() })

const [PREMIERE, LIMITED, CINEMAS, DIGITAL, DISC] = [1, 2, 3, 4, 5]
const film = (release_date: string, ...releases: Array<[type: number, day: string]>) => upcomingRelease({
  status: 'Post Production',
  release_date,
  releases: releases.map(([type, day]) => ({ type, release_date: `${day}T00:00:00.000Z`, certification: '' })),
})

it("goes by the first cinema or digital release in the user's country", () => {
  expect(film('2026-11-13', [PREMIERE, '2026-10-10'], [DIGITAL, '2027-03-01'], [CINEMAS, '2027-01-05'])).toBe('In cinemas on January 5, 2027')
  expect(film('2027-01-01', [DIGITAL, '2027-01-15'], [CINEMAS, '2027-01-15'])).toBe('In cinemas on January 15, 2027')
  expect(film('2026-11-13', [DIGITAL, '2026-12-24'])).toBe('Digital release on December 24, 2026')
  expect(film('2027-02-01', [CINEMAS, '2026-12-23'], [DIGITAL, '2027-03-01'])).toBeNull()
  expect(film('2026-12-11', [LIMITED, '2026-12-11'], [CINEMAS, '2027-01-15'])).toBe('In cinemas on January 15, 2027')
  expect(film('2026-12-11', [LIMITED, '2027-01-15'])).toBe('In some cinemas on January 15, 2027')
})

it('goes by the general date when the country has neither', () => {
  expect(film('2027-06-30')).toBe('Comes out on June 30, 2027')
  expect(film('2027-06-30', [PREMIERE, '2026-10-10'])).toBe('Comes out on June 30, 2027')
  expect(film('1971-07-16', [DISC, '2027-01-25'])).toBeNull()
  expect(film('')).toBeNull()
})

it('counts the days to the next episode, and drops it the day after it aired', () => {
  const next = (air_date: string | null) => upcomingEpisode({ season_number: 2, episode_number: 5, air_date } as TMDbEpisode)
  expect(next('2027-01-04')).toBe('S2E5 on Monday, January 4 (in 12 days)')
  expect(next('2026-12-24')).toBe('S2E5 on Thursday, December 24 (tomorrow)')
  expect(next('2026-12-23')).toBe('S2E5 on Wednesday, December 23 (today)')
  expect([next('2026-12-22'), next(null), upcomingEpisode(null)]).toEqual([null, null, null])
})

it('puts a series in the order it came out, films without a date last', () => {
  const films = ['2015-12-15', '', '1977-05-25', '1999-05-19'].map((release_date) => ({ release_date }) as TMDbSearchResult)
  expect(inReleaseOrder(films).map((f) => f.release_date)).toEqual(['1977-05-25', '1999-05-19', '2015-12-15', ''])
})
