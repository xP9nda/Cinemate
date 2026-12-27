import { describe, expect, it } from 'vitest'
import { contentsLabel, mediaIdsOf, ownsPart, toggleEpisode, toggleSeason } from './collection'

const season2 = ['2:1', '2:2', '2:3']

describe('collection contents', () => {
  it('finds every film of a box set', () => {
    const films = ['movie:1', 'movie:2'].map((mediaId) => ({ mediaId, title: mediaId, posterPath: null }))
    expect(mediaIdsOf({ mediaId: 'movie:1', films })).toEqual(['movie:1', 'movie:2'])
    expect(mediaIdsOf({ mediaId: 'tv:1' })).toEqual(['tv:1'])
    expect(mediaIdsOf({ mediaId: null })).toEqual([])
  })

  it('counts an episode as owned with its season or the entire show', () => {
    expect(ownsPart([{}], '4:2')).toBe(true)
    expect(ownsPart([{ parts: ['1'] }], '1:3')).toBe(true)
    expect(ownsPart([{ parts: ['1'] }], '11:3')).toBe(false)
    expect(ownsPart([{ parts: ['1:3'] }], '1')).toBe(false)
    expect(ownsPart([], '1')).toBe(false)
  })

  it('ticks seasons and episodes', () => {
    expect(toggleSeason(['1', '2:1'], '2')).toEqual(['1', '2'])
    expect(toggleSeason(['1', '2'], '2')).toEqual(['1'])
    expect(toggleEpisode(['1', '2'], '2:2', season2)).toEqual(['1', '2:1', '2:3'])
    expect(toggleEpisode(['1', '2:1', '2:3'], '2:2', season2)).toEqual(['1', '2'])
    expect(toggleEpisode(['2:1'], '2:1', season2)).toEqual([])
  })

  it('describes the contents', () => {
    expect(contentsLabel({})).toBe('')
    expect(contentsLabel({ parts: ['2'] })).toBe('Season 2')
    expect(contentsLabel({ parts: ['10', '2', '1', '3', '4:7', '4:1', '4:2'] })).toBe('Seasons 1-3, 10 / S4E1-2, 7')
  })
})
