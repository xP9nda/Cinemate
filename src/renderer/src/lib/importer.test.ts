import { describe, expect, it, vi } from 'vitest'
import type { CustomList, LibraryEntry, RatingSystem, WatchHistoryEntry } from '../types'
import { mergeImport, type FoundItem, type ImportOutcome } from './importer'
import { parseBackup, type RawImportItem } from './importHelpers'
import { buildLibEntry } from './mediaActions'

vi.mock('./db')

const item = (patch: Partial<RawImportItem>): RawImportItem => ({
  title: 'Title', year: 2020, tmdbId: 1, mediaType: 'tv', status: 'in_progress', userRating: null, review: '',
  plays: [], episodes: {}, seasonRatings: {}, airedEpisodes: null, ...patch,
})
const watched = (at: string, rating: number | null = null) => ({ plays: [{ watchedAt: at }], rating, note: '' })
const found = (patch: Partial<RawImportItem>, episodeCount: number | null = 2, mediaType: 'movie' | 'tv' | 'anime' = 'tv'): FoundItem =>
  ({ item: item(patch), target: { mediaType, tmdbId: 1, title: 'Title', releaseYear: 2020, runtime: 40 }, episodeCount, seasons: [] })

interface Here { library?: LibraryEntry[]; watchHistory?: WatchHistoryEntry[]; lists?: CustomList[]; ratingSystem?: RatingSystem }
const merge = (items: FoundItem[], here: Here = {}, lists: Parameters<typeof mergeImport>[1] = [], collection: Parameters<typeof mergeImport>[2] = []): ImportOutcome =>
  mergeImport(items, lists, collection, {
    library: Object.fromEntries((here.library ?? []).map((e) => [e.id, e])),
    watchHistory: here.watchHistory ?? [], lists: here.lists ?? [], collection: [],
    settings: { ratingSystem: here.ratingSystem ?? '10star' },
  })
const show = (patch: Partial<LibraryEntry>): LibraryEntry =>
  ({ ...buildLibEntry(1, 'tv', 'Title', null, null, 2020, 'in_progress'), ...patch })

describe('mergeImport', () => {
  it('finishes a show once its regular episodes are all there, specials aside', () => {
    const episodes = { '0:1': watched('2026-01-01'), '1:1': watched('2026-01-02') }
    expect(merge([found({ episodes })]).entries[0].status).toBe('in_progress')
    expect(merge([found({ episodes: { ...episodes, '1:2': watched('2026-01-03') } })]).entries[0].status).toBe('watched')
  })

  it('adds nothing when the same file is imported again', () => {
    const file = [found({ episodes: { '1:1': watched('2026-01-02'), '1:2': watched('2026-01-02T20:00:00') } })]
    const first = merge(file)
    expect(first).toMatchObject({ added: 1, plays: { length: 2 } })
    const again = merge(file, { library: first.entries, watchHistory: first.plays })
    expect(again).toMatchObject({ added: 0, merged: 0, unchanged: 1, plays: [] })
  })

  it('leaves a dropped show dropped and a rewatch going', () => {
    const episodes = { '1:1': watched('2020-01-01') }
    expect(merge([found({ episodes })], { library: [show({ status: 'dropped' })] }).entries[0].status).toBe('dropped')
    const rewatch = show({ rewatchStartedAt: Date.parse('2026-01-01'), tvProgress: { '1:1': { watchedAt: null, rating: null, note: '' } } })
    const [entry] = merge([found({ status: 'watched', episodes })], { library: [rewatch] }).entries
    expect(entry).toMatchObject({ status: 'in_progress', tvProgress: { '1:1': { watchedAt: null } } })
  })

  it("converts ratings to the user's scale and keeps those already given", () => {
    const episodes = { '1:1': watched('2026-01-02', 7), '1:2': watched('2026-01-02', 10) }
    const mine = show({ userRating: 3, tvProgress: { '1:2': { watchedAt: null, rating: 2.5, note: '' } } })
    const [entry] = merge([found({ userRating: 10, episodes })], { library: [mine], ratingSystem: '5star' }).entries
    expect(entry).toMatchObject({ userRating: 3, tvProgress: { '1:1': { rating: 3.5 }, '1:2': { rating: 2.5 } } })
  })

  it('leaves a smart list alone and finds anime in the library for list and collection items', () => {
    const anime = { ...show({}), id: 'anime:1', mediaType: 'anime' as const }
    const smart: CustomList = {
      id: 'smart', name: 'Best', description: '', createdAt: 0, itemIds: [],
      rules: { enabled: true, combinator: 'all', rules: [] },
    }
    const listed = { mediaType: 'tv' as const, tmdbId: 1, title: 'Title', year: 2020, notes: null }
    const owned = { mediaType: 'tv' as const, tmdbId: 1, title: 'Title', year: 2020, format: 'blu-ray' as const, purchasedDate: '2026-01-02', notes: '' }
    const result = merge([], { library: [anime], lists: [smart] },
      [{ name: 'best', description: '', createdAt: '2026-01-01', items: [listed] }], [owned, owned])
    expect(result.lists).toMatchObject([{ name: 'best', itemIds: ['anime:1'] }])
    expect(result.lists[0].id).not.toBe('smart')
    expect(result.collection).toMatchObject([{ mediaId: 'anime:1', purchasedDate: '2026-01-02' }])
  })
})

describe('parseBackup', () => {
  it('reads an export, and leaves out what it does not have', () => {
    const backup = parseBackup(JSON.stringify({ library: [{ id: 'movie:1' }], watchHistory: [], lists: [] }))
    expect(backup).toMatchObject({ library: [{ id: 'movie:1' }], watchHistory: [], lists: [] })
    expect(backup.settings).toBeUndefined()
  })

  it('refuses anything else', () => {
    for (const text of ['', 'null', '[]', '{}', '{"library":{},"watchHistory":[]}', '{"library":[]}']) {
      expect(() => parseBackup(text), text).toThrow('not a Cinemate backup')
    }
    expect(() => parseBackup('{"library":[null],"watchHistory":[]}')).toThrow("its library can't be read")
    expect(() => parseBackup('{"library":[],"watchHistory":[],"settings":[]}')).toThrow("its settings can't be read")
  })
})
