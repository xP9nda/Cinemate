import { useState, useEffect, useMemo, useRef } from 'react'
import { Film, Tv, Layers, Star } from 'lucide-react'
import { getMovieGenres, getTVGenres, discoverMovies, discoverTV } from '../lib/tmdb'
import { DECADES, FILTERS_KEY, SORT_OPTIONS, discoverParams, readFilters, type DiscoverFilters, type MediaFilter } from '../lib/discover'
import { useStore } from '../lib/store'
import { usePages, type FetchPage } from '../lib/usePages'
import { DiscoverFilterRow } from '../components/shared/DiscoverFilterRow'
import { MediaCard, MediaCardSkeleton } from '../components/shared/MediaCard'
import { PosterGrid } from '../components/shared/PosterGrid'
import { LoadMore } from '../components/shared/LoadMore'
import { EmptyState } from '../components/shared/EmptyState'
import { TabButtons } from '../components/shared/TabButtons'
import { Skeleton } from '../components/ui/skeleton'
import { cn, countryOf } from '../lib/utils'
import type { TMDbGenre, TMDbSearchResult } from '../types'

const CARD_WIDTH = 150

const MEDIA_TABS: { value: MediaFilter; label: string; icon: React.ReactNode }[] = [
  { value: 'all', label: 'All', icon: <Layers className="h-3.5 w-3.5" /> },
  { value: 'movie', label: 'Movies', icon: <Film className="h-3.5 w-3.5" /> },
  { value: 'tv', label: 'TV Shows', icon: <Tv className="h-3.5 w-3.5" /> },
  { value: 'anime', label: 'Anime', icon: <Star className="h-3.5 w-3.5" /> }
]

type Found = TMDbSearchResult & { mine: boolean }

/**
 * One page of films or shows, each marked as what it is (only mixed results come with that) and
 * as in the library or not. That is decided here, so a title added from its card stays in place.
 */
async function discover(type: 'movie' | 'tv', filters: DiscoverFilters, country: string, page: number): ReturnType<FetchPage<Found>> {
  const data = await (type === 'movie' ? discoverMovies : discoverTV)(discoverParams(type, filters, country), page)
  const { library } = useStore.getState()
  const ids = type === 'movie' ? ['movie'] : ['tv', 'anime']
  return { ...data, results: data.results.map((r) => ({ ...r, media_type: type, mine: ids.some((t) => `${t}:${r.id}` in library) })) }
}

export function Discover() {
  const apiKey = useStore(s => s.settings.apiKey)
  const country = useStore(s => countryOf(s.settings))
  const [genres, setGenres] = useState<TMDbGenre[] | null>(null)
  const [filters, setFilters] = useState(readFilters)
  const { mediaType, sortBy, genre: selectedGenre, decade: selectedDecade, hideMine } = filters
  const scrollRef = useRef<HTMLDivElement>(null)

  const setFilter = (patch: Partial<DiscoverFilters>) => {
    const next = { ...filters, ...patch }
    if (JSON.stringify(next) === JSON.stringify(filters)) return   // what is loaded stays
    setFilters(next)
    localStorage.setItem(FILTERS_KEY, JSON.stringify(next))
  }

  const showGenres = mediaType === 'movie' || mediaType === 'tv'

  useEffect(() => {
    setGenres(null)
    if (!apiKey || !showGenres) return
    let cancelled = false
    const request = mediaType === 'movie' ? getMovieGenres() : getTVGenres()
    request.then((d) => d.genres, () => []).then((g) => { if (!cancelled) setGenres(g) })
    return () => { cancelled = true }
  }, [mediaType, showGenres, apiKey])

  const fetchPage = useMemo<FetchPage<Found> | null>(() => {
    if (!apiKey) return null
    if (mediaType !== 'all') return (page) => discover(mediaType === 'movie' ? 'movie' : 'tv', filters, country, page)
    const rank = (r: TMDbSearchResult): string | number =>
      (sortBy === 'newest' ? r.release_date || r.first_air_date : r[sortBy]) || 0
    return async (page) => {
      const [movies, shows] = await Promise.all([discover('movie', filters, country, page), discover('tv', filters, country, page)])
      return {
        results: [...movies.results, ...shows.results].sort((a, b) => rank(a) < rank(b) ? 1 : rank(a) > rank(b) ? -1 : 0),
        total_pages: Math.max(movies.total_pages, shows.total_pages),
      }
    }
  }, [apiKey, filters, country])

  const pages = usePages(fetchPage)
  const shown = hideMine ? pages.items.filter((r) => !r.mine) : pages.items
  const hidden = pages.items.length - shown.length
  useEffect(() => { scrollRef.current?.scrollTo(0, 0) }, [fetchPage])

  const pill = (active: boolean) => cn(
    'px-2.5 py-1 rounded-full text-xs transition-colors cursor-pointer',
    active ? 'bg-primary/15 text-primary' : 'bg-secondary text-muted-foreground hover:text-foreground'
  )

  return (
    <div className="flex flex-col h-full">
      {/* Header/filters. In a small window they scroll, so that there is room for the results. */}
      <div className="p-4 border-b border-border/50 space-y-3 max-h-[50%] overflow-y-auto">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="font-serif text-xl font-normal mr-4">Discover</h1>
          <TabButtons
            options={MEDIA_TABS}
            value={mediaType}
            onChange={(type) => setFilter({ mediaType: type, genre: null })}
          />
        </div>

        {/* Sort */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground font-medium">Sort:</span>
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setFilter({ sortBy: opt.value })}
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
            <button onClick={() => setFilter({ genre: null })} aria-pressed={selectedGenre === null} className={pill(selectedGenre === null)}>
              All
            </button>
            {!genres
              ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-6 w-16 rounded-full" />)
              : genres.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => setFilter({ genre: selectedGenre === g.id ? null : g.id })}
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
          <button onClick={() => setFilter({ decade: null })} aria-pressed={selectedDecade === null} className={pill(selectedDecade === null)}>
            All
          </button>
          {DECADES.map((d) => (
            <button
              key={d}
              onClick={() => setFilter({ decade: selectedDecade === d ? null : d })}
              aria-pressed={selectedDecade === d}
              className={pill(selectedDecade === d)}
            >
              {d === -1 ? 'Earlier' : `${d}s`}
            </button>
          ))}
        </div>

        <DiscoverFilterRow filters={filters} onChange={setFilter} />
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="p-4">
          {!apiKey ? (
            <EmptyState icon={Film} title="No API key" description="Configure your TMDb API key in Settings to use Discover." />
          ) : shown.length > 0 ? (
            <>
              <PosterGrid items={shown} cardWidth={CARD_WIDTH}>
                {(item) => <MediaCard key={`${item.media_type}:${item.id}`} item={item} backLabel="Discover" width={CARD_WIDTH} />}
              </PosterGrid>
              {hidden > 0 && <p className="pt-4 text-center text-xs text-muted-foreground">{hidden} hidden, already in your library</p>}
              <LoadMore pages={pages} />
            </>
          ) : hidden > 0 ? (
            <EmptyState
              icon={Film}
              title="Nothing new"
              description={pages.page < pages.totalPages
                ? `The first ${hidden} matches are all in your library.`
                : 'Everything that matches is already in your library.'}
              action={<LoadMore pages={pages} />}
            />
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
