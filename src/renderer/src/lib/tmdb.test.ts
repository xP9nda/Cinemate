import { expect, it, vi } from 'vitest'
import type { TMDbMovie, TMDbTV } from '../types'
import { forCountry, setCountry } from './tmdb'

vi.mock('./db')

const release = (certification: string) => ({ certification, release_date: '2020-01-01T00:00:00.000Z', type: 3 })

it("keeps the user's country only, and the US age rating when theirs has none", () => {
  setCountry('NL')
  const watch = { NL: { link: 'nl', flatrate: [] }, US: { link: 'us' } }
  const film = {
    'watch/providers': { results: watch },
    release_dates: { results: [
      { iso_3166_1: 'US', release_dates: [release(''), release('PG-13')] },
      { iso_3166_1: 'NL', release_dates: [release(''), release('12')] },
    ] },
  }
  expect(forCountry<TMDbMovie>(film)).toEqual({
    watch: watch.NL, age_rating: { value: '12', country: 'NL' }, releases: [release(''), release('12')],
  })
  const ratings = { content_ratings: { results: [{ iso_3166_1: 'NL', rating: 'NR' }, { iso_3166_1: 'US', rating: 'TV-MA' }] } }
  expect(forCountry<TMDbTV>(ratings)).toEqual({ watch: null, age_rating: { value: 'TV-MA', country: 'US' } })
  expect(forCountry<TMDbTV>({})).toEqual({ watch: null, age_rating: null })
})
