import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryEntry, TMDbSeason, WatchHistoryEntry } from '../types'
import { buildLibEntry } from './mediaActions'
import { useStore } from './store'
import { dayKey, localDT } from './utils'

vi.mock('./db')
const show = vi.hoisted(() => ({ seasons: [] as TMDbSeason[] }))
vi.mock('./tmdb', () => ({
  getTV: async () => ({ id: 1, seasons: [], episode_run_time: [45] }),
  getRegularSeasons: async () => show.seasons,
}))

const TARGET = { mediaType: 'tv', tmdbId: 1 } as const
const DAY = 24 * 60 * 60 * 1000
const NOW = Date.now()
const daysAgo = (n: number): number => NOW - n * DAY

/** Season 1, with an episode for each air date given as days ago (negative: still to come). */
function airs(...days: number[]): void {
  show.seasons = [{
    season_number: 1,
    episodes: days.map((d, i) => ({
      season_number: 1, episode_number: i + 1, name: '', runtime: 40, air_date: dayKey(daysAgo(d)),
    })),
  } as TMDbSeason]
}

const play = (episodeKey: string | undefined, days: number, mediaId = 'tv:1'): WatchHistoryEntry => ({
  id: `${mediaId} ${episodeKey} ${days}`, mediaId, episodeKey, watchedAt: daysAgo(days),
  watchedAtDT: localDT(new Date(daysAgo(days))), note: '',
})

/** A show in the library whose episodes were last watched so many days ago. */
function showWatched(status: LibraryEntry['status'], episodes: Record<string, number>): LibraryEntry {
  return {
    ...buildLibEntry(1, 'tv', 'Show', null, null, 2020, status),
    tvProgress: Object.fromEntries(Object.entries(episodes).map(([key, days]) =>
      [key, { watchedAt: play(key, days).watchedAtDT, rating: null, note: '' }])),
  }
}

const entry = (id = 'tv:1'): LibraryEntry => useStore.getState().library[id]
const log = async (p: WatchHistoryEntry): Promise<void> => {
  await useStore.getState().addHistory(p)
  await useStore.getState().logEpisode(TARGET, p)
}
function start(entries: LibraryEntry[], watchHistory: WatchHistoryEntry[] = []): void {
  useStore.setState({
    library: Object.fromEntries(entries.map((e) => [e.id, e])),
    watchHistory: watchHistory.sort((a, b) => b.watchedAt - a.watchedAt),
    lists: [],
  })
}

beforeEach(() => {
  airs(30, 20)
  start([])
})

describe('show status', () => {
  it('is watched once every regular episode is, whatever happens to its specials', async () => {
    await log(play('0:1', 3))
    await log(play('1:1', 2))
    expect(entry().status).toBe('in_progress')
    await log(play('1:2', 1))
    await vi.waitFor(() => expect(entry().status).toBe('watched'))
    await useStore.getState().removeEpisodePlays(TARGET, '0:1')
    expect(entry().status).toBe('watched')
    await useStore.getState().removeEpisodePlays(TARGET, '1:1')
    expect(entry().status).toBe('in_progress')
  })

  it('counts a caught-up show as watched only when the setting says so', async () => {
    airs(30, 20, -5)
    start([showWatched('in_progress', { '1:1': 10, '1:2': 9 })])
    const { settings } = useStore.getState()
    useStore.setState({ settings: { ...settings, markCaughtUpAsWatched: false } })
    await useStore.getState().reconcileCaughtUp(TARGET)
    expect(entry().status).toBe('in_progress')
    useStore.setState({ settings: { ...settings, markCaughtUpAsWatched: true } })
    await useStore.getState().reconcileCaughtUp(TARGET)
    expect(entry().status).toBe('watched')
  })

  it('returns to the status it had when it leaves the watchlist again', async () => {
    start([showWatched('dropped', { '1:1': 5 })], [play('1:1', 5)])
    await useStore.getState().toggleWatchlist(TARGET)
    expect(entry().status).toBe('watchlist')
    await useStore.getState().toggleWatchlist(TARGET)
    expect(entry().status).toBe('dropped')
  })
})

describe('rewatching', () => {
  it('from an earlier date counts what was played since, and can be undone', async () => {
    const watched = showWatched('watched', { '1:1': 3, '1:2': 50 })
    watched.tvProgress!['1:2'].rating = 9
    start([watched], [play('1:1', 60), play('1:2', 50), play('1:1', 3)])

    await useStore.getState().startRewatch(TARGET, daysAgo(7))
    expect(entry()).toMatchObject({ status: 'in_progress', rewatchStartedAt: daysAgo(7) })
    expect(entry().tvProgress!['1:1'].watchedAt).toBe(play('1:1', 3).watchedAtDT)
    expect(entry().tvProgress!['1:2']).toMatchObject({ watchedAt: null, rating: 9 })

    await useStore.getState().undoRewatch(TARGET)
    expect(entry()).toMatchObject({ status: 'watched', rewatchStartedAt: undefined })
    expect(entry().tvProgress!['1:2'].watchedAt).toBe(play('1:2', 50).watchedAtDT)
  })

  it('is over at once when everything was already played since then', async () => {
    start([showWatched('watched', { '1:1': 3, '1:2': 2 })], [play('1:1', 3), play('1:2', 2)])
    await useStore.getState().startRewatch(TARGET, daysAgo(7))
    expect(entry().status).toBe('watched')
  })

  it("never starts in the future, where new plays wouldn't count", async () => {
    start([showWatched('watched', { '1:1': 3 })], [play('1:1', 3)])
    await useStore.getState().startRewatch(TARGET, Date.now() + DAY)
    expect(entry().rewatchStartedAt).toBeLessThanOrEqual(Date.now())
  })

  it("doesn't fall back on a play from before it when one of its own is removed", async () => {
    start([showWatched('watched', { '1:1': 50 })], [play('1:1', 50)])
    await useStore.getState().startRewatch(TARGET, daysAgo(7))
    await log(play('1:1', 1))
    await useStore.getState().removeHistory(play('1:1', 1).id)
    expect(entry().tvProgress?.['1:1']?.watchedAt ?? null).toBeNull()
    expect(entry().status).toBe('in_progress')
  })
})

describe('plays', () => {
  it('that are older than the last one leave its date alone', async () => {
    await log(play('1:1', 1))
    await log(play('1:1', 40))
    expect(entry().tvProgress!['1:1'].watchedAt).toBe(play('1:1', 1).watchedAtDT)
  })

  it('take a title with them when nothing else is known about it, but not its place in a list', async () => {
    const [plain, rated] = [1, 2].map((id) => buildLibEntry(id, 'movie', `Movie ${id}`, null, null, 2020, 'watched'))
    rated.userRating = 8
    start([plain, rated], [play(undefined, 1, 'movie:1'), play(undefined, 1, 'movie:2')])
    useStore.setState({ lists: [{ id: 'l', name: 'List', description: '', createdAt: 0, itemIds: ['movie:1'] }] })
    await useStore.getState().bulkRemoveHistory(useStore.getState().watchHistory.map((h) => h.id))
    expect(entry('movie:1')).toBeUndefined()
    expect(entry('movie:2')).toMatchObject({ status: 'watchlist', userRating: 8 })
    expect(useStore.getState().lists[0]).toMatchObject({ itemIds: ['movie:1'], itemMeta: { 'movie:1': { title: 'Movie 1' } } })
  })
})

it('switching the rating scale converts ratings and smart list rules, and back', async () => {
  const rated = showWatched('watched', { '1:1': 1 })
  Object.assign(rated, { userRating: 9, seasonRatings: { 1: 7 } })
  rated.tvProgress!['1:1'].rating = 10
  start([rated])
  useStore.setState({ lists: [{
    id: 'l', name: 'Best', description: '', createdAt: 0, itemIds: ['tv:1'],
    rules: { enabled: true, combinator: 'all', rules: [{ id: 'r', field: 'userRating', operator: 'gte', value: 8 }] },
  }] })
  await useStore.getState().setRatingSystem('5star')
  expect(entry()).toMatchObject({ userRating: 4.5, seasonRatings: { 1: 3.5 }, tvProgress: { '1:1': { rating: 5 } } })
  expect(useStore.getState().lists[0]).toMatchObject({ itemIds: ['tv:1'], rules: { rules: [{ value: 4 }] } })
  await useStore.getState().setRatingSystem('10star')
  expect(entry()).toMatchObject({ userRating: 9, seasonRatings: { 1: 7 }, tvProgress: { '1:1': { rating: 10 } } })
})

describe('logging the episodes of a show', () => {
  it('logs only the ones without a watched marker when asked to', async () => {
    airs(3, 2, 1, -5)
    useStore.setState({ library: { 'tv:1': showWatched('in_progress', { '1:1': 3 }) }, watchHistory: [play('1:1', 3)], lists: [] })
    expect(await useStore.getState().logAllEpisodes(TARGET, show.seasons, true)).toBe(2)
    expect(useStore.getState().watchHistory.map((h) => h.episodeKey).sort()).toEqual(['1:1', '1:2', '1:3'])
    expect(await useStore.getState().logAllEpisodes(TARGET, show.seasons, true)).toBe(0)
    expect(await useStore.getState().logAllEpisodes(TARGET, show.seasons)).toBe(3)
  })
})
