import { useState, useEffect, useMemo, useRef } from 'react'
import { Film, Tv, Layers, Star } from 'lucide-react'
import { getMovieGenres, getTVGenres, discoverMovies, discoverTV } from '../lib/tmdb'
import { useStore } from '../lib/store'
import { usePages, type FetchPage } from '../lib/usePages'
import { MediaCard, MediaCardSkeleton } from '../components/shared/MediaCard'
import { PosterGrid } from '../components/shared/PosterGrid'
import { LoadMore } from '../components/shared/LoadMore'
import { EmptyState } from '../components/shared/EmptyState'
import { Skeleton } from '../components/ui/skeleton'
import { cn } from '../lib/utils'
import type { TMDbGenre, TMDbSearchResult } from '../types'

const currentDecade = Math.floor(new Date().getFullYear() / 10) * 10
const DECADES = Array.from(
  { length: (currentDecade - 1920) / 10 + 1 },
  (_, i) => currentDecade - i * 10
).concat([-1]) // -1 = pre-1920

const SORT_OPTIONS = [
  { value: 'popularity', label: 'Most Popular' },
  { value: 'vote_average', label: 'Highest Rated' },
  { value: 'newest', label: 'Newest' }
] as const

type SortBy = typeof SORT_OPTIONS[number]['value']
type MediaFilter = 'all' | 'movie' | 'tv' | 'anime'

const CARD_WIDTH = 150

const MEDIA_TABS: { value: MediaFilter; label: string; icon: React.ReactNode }[] = [
  { value: 'all', label: 'All', icon: <Layers className="h-3.5 w-3.5" /> },
  { value: 'movie', label: 'Movies', icon: <Film className="h-3.5 w-3.5" /> },
  { value: 'tv', label: 'TV Shows', icon: <Tv className="h-3.5 w-3.5" /> },
  { value: 'anime', label: 'Anime', icon: <Star className="h-3.5 w-3.5" /> }
]

/** One page of films or shows, each marked as what it is: only mixed results come with that. */
async function discover(type: 'movie' | 'tv', filters: {
  sortBy: SortBy; decade: number | null; genre?: number | null; country?: string
}, page: number): ReturnType<FetchPage<TMDbSearchResult>> {
  const { sortBy, decade, genre, country } = filters
  const date = type === 'movie' ? 'primary_release_date' : 'first_air_date'
  const params: Record<string, string | number> = {
    sort_by: `${sortBy === 'newest' ? date : sortBy}.desc`,
    'vote_count.gte': sortBy === 'vote_average' ? 500 : 50,
  }
  if (genre) params.with_genres = genre
  if (country) params.with_origin_country = country
  if (decade === -1) {
    params[`${date}.lte`] = '1919-12-31'
  } else if (decade) {
    params[`${date}.gte`] = `${decade}-01-01`
    params[`${date}.lte`] = `${decade + 9}-12-31`
  }
  const data = await (type === 'movie' ? discoverMovies : discoverTV)(params, page)
  return { ...data, results: data.results.map((r) => ({ ...r, media_type: type })) }
}

export function Discover() {
  const apiKey = useStore(s => s.settings.apiKey)
  const [mediaType, setMediaType] = useState<MediaFilter>('all')
  const [genres, setGenres] = useState<TMDbGenre[] | null>(null)
  const [selectedGenre, setSelectedGenre] = useState<number | null>(null)
  const [selectedDecade, setSelectedDecade] = useState<number | null>(null)
  const [sortBy, setSortBy] = useState<SortBy>('popularity')
  const scrollRef = useRef<HTMLDivElement>(null)

  const showGenres = mediaType === 'movie' || mediaType === 'tv'

  useEffect(() => {
    setGenres(null)
    if (!apiKey || !showGenres) return
    let cancelled = false
    const request = mediaType === 'movie' ? getMovieGenres() : getTVGenres()
    request.then((d) => d.genres, () => []).then((g) => { if (!cancelled) setGenres(g) })
    return () => { cancelled = true }
  }, [mediaType, showGenres, apiKey])

  const fetchPage = useMemo<FetchPage<TMDbSearchResult> | null>(() => {
    if (!apiKey) return null
    const filters = { sortBy, decade: selectedDecade }
    if (mediaType === 'anime') return (page) => discover('tv', { ...filters, genre: 16, country: 'JP' }, page)
    if (mediaType !== 'all') return (page) => discover(mediaType, { ...filters, genre: selectedGenre }, page)
    const rank = (r: TMDbSearchResult): string | number =>
      (sortBy === 'newest' ? r.release_date || r.first_air_date : r[sortBy]) || 0
    return async (page) => {
      const [movies, shows] = await Promise.all([discover('movie', filters, page), discover('tv', filters, page)])
      return {
        results: [...movies.results, ...shows.results].sort((a, b) => rank(a) < rank(b) ? 1 : rank(a) > rank(b) ? -1 : 0),
        total_pages: Math.max(movies.total_pages, shows.total_pages),
      }
    }
  }, [apiKey, mediaType, selectedGenre, selectedDecade, sortBy])

  const pages = usePages(fetchPage)
  useEffect(() => { scrollRef.current?.scrollTo(0, 0) }, [fetchPage])

  const pill = (active: boolean) => cn(
    'px-2.5 py-1 rounded-full text-xs transition-colors cursor-pointer',
    active ? 'bg-primary/15 text-primary' : 'bg-secondary text-muted-foreground hover:text-foreground'
  )

  return (
    <div className="flex flex-col h-full">
      {/* Header/filters */}
      <div className="p-4 border-b border-border/50 space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="font-serif text-xl font-normal mr-4">Discover</h1>
          {MEDIA_TABS.map((tab) => (
            <button
              key={tab.value}
              onClick={() => { setMediaType(tab.value); setSelectedGenre(null) }}
              aria-pressed={mediaType === tab.value}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm transition-colors cursor-pointer ${mediaType === tab.value ? 'bg-primary/15 text-primary font-medium' : 'text-muted-foreground hover:bg-secondary'}`}
            >
              {tab.icon} {tab.label}
            </button>
          ))}
        </div>

        {/* Sort */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground font-medium">Sort:</span>
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setSortBy(opt.value)}
              aria-pressed={sortBy === opt.value}
              className={cn(pill(sortBy === opt.value), 'rounded-md')}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Genres */}
        {showGenres && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground font-medium">Genre:</span>
            <button onClick={() => setSelectedGenre(null)} aria-pressed={selectedGenre === null} className={pill(selectedGenre === null)}>
              All
            </button>
            {!genres
              ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-6 w-16 rounded-full" />)
              : genres.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => setSelectedGenre(selectedGenre === g.id ? null : g.id)}
                    aria-pressed={selectedGenre === g.id}
                    className={pill(selectedGenre === g.id)}
                  >
                    {g.name}
                  </button>
                ))}
          </div>
        )}

        {/* Decades */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground font-medium">Decade:</span>
          <button onClick={() => setSelectedDecade(null)} aria-pressed={selectedDecade === null} className={pill(selectedDecade === null)}>
            All
          </button>
          {DECADES.map((d) => (
            <button
              key={d}
              onClick={() => setSelectedDecade(selectedDecade === d ? null : d)}
              aria-pressed={selectedDecade === d}
              className={pill(selectedDecade === d)}
            >
              {d === -1 ? 'Earlier' : `${d}s`}
            </button>
          ))}
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="p-4">
          {!apiKey ? (
            <EmptyState icon={Film} title="No API key" description="Configure your TMDb API key in Settings to use Discover." />
          ) : pages.items.length > 0 ? (
            <>
              <PosterGrid items={pages.items} cardWidth={CARD_WIDTH}>
                {(item) => <MediaCard key={`${item.media_type}:${item.id}`} item={item} backLabel="Discover" width={CARD_WIDTH} />}
              </PosterGrid>
              <LoadMore pages={pages} />
            </>
          ) : pages.error ? (
            <EmptyState icon={Film} title="Something went wrong" description={pages.error} action={<LoadMore pages={pages} />} />
          ) : pages.page === 0 ? (
            <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, ${CARD_WIDTH}px)` }}>
              {Array.from({ length: 16 }, (_, i) => <MediaCardSkeleton key={i} width={CARD_WIDTH} />)}
            </div>
          ) : (
            <EmptyState icon={Film} title="No results" description="Try adjusting your filters." />
          )}
        </div>
      </div>
    </div>
  )
}
