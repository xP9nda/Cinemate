import { Fragment, useState, useEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search as SearchIcon } from 'lucide-react'
import { searchMulti, searchMovies, searchTV, searchPeople, isAnime } from '../lib/tmdb'
import { useStore } from '../lib/store'
import { usePages } from '../lib/usePages'
import { profileUrl } from '../lib/utils'
import { Input } from '../components/ui/input'
import { MediaCard, MediaCardSkeleton } from '../components/shared/MediaCard'
import { PosterGrid } from '../components/shared/PosterGrid'
import { LoadMore } from '../components/shared/LoadMore'
import { EmptyState } from '../components/shared/EmptyState'
import { TabButtons } from '../components/shared/TabButtons'
import type { TMDbSearchResult, TMDbPerson } from '../types'

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'movie', label: 'Movies' },
  { value: 'tv', label: 'TV Shows' },
  { value: 'anime', label: 'Anime' },
  { value: 'person', label: 'People' }
] as const

type TabValue = typeof TABS[number]['value']
type PersonResult = TMDbPerson & { media_type: 'person' }
type Found = TMDbSearchResult | PersonResult

const isPerson = (r: Found): r is PersonResult => r.media_type === 'person'

/** One page of results, each marked as what it is: only mixed results come with that. */
async function search(tab: TabValue, query: string, page: number): Promise<{ results: Found[]; total_pages: number }> {
  if (tab === 'all') {
    const data = await searchMulti(query, page)
    return { ...data, results: [...data.results].sort((a, b) => Number(isPerson(a)) - Number(isPerson(b))) }
  }
  if (tab === 'person') {
    const data = await searchPeople(query, page)
    return { ...data, results: data.results.map((p) => ({ ...p, media_type: 'person' })) }
  }
  if (tab === 'movie') {
    const data = await searchMovies(query, page)
    return { ...data, results: data.results.map((r) => ({ ...r, media_type: 'movie' })) }
  }
  // TMDb lists anime among the shows.
  const data = await searchTV(query, page)
  return {
    ...data,
    results: data.results.filter((r) => isAnime(r) === (tab === 'anime')).map((r) => ({ ...r, media_type: 'tv' })),
  }
}

export function Search() {
  const apiKey = useStore(s => s.settings.apiKey)
  const [query, setQuery] = useState(() => sessionStorage.getItem('search:query') ?? '')
  const [tab, setTab] = useState<TabValue>(
    () => TABS.find((t) => t.value === sessionStorage.getItem('search:tab'))?.value ?? 'all'
  )
  const scrollRef = useRef<HTMLDivElement>(null)

  // The search follows the typing once it pauses.
  const wanted = query.trim()
  const [term, setTerm] = useState(wanted)
  useEffect(() => {
    const timer = setTimeout(() => setTerm(wanted), 350)
    return () => clearTimeout(timer)
  }, [wanted])

  const fetchPage = useMemo(
    () => apiKey && term ? (page: number) => search(tab, term, page) : null,
    [apiKey, tab, term]
  )
  const pages = usePages(fetchPage)
  useEffect(() => { scrollRef.current?.scrollTo(0, 0) }, [fetchPage])

  // The titles of a page and then its people, page after page: with all titles first, every
  // page that loads while scrolling would push the people away.
  const parts: Array<{ titles: TMDbSearchResult[]; people: PersonResult[] }> = []
  for (const r of pages.items) {
    let part = parts[parts.length - 1]
    if (!part || (part.people.length > 0 && !isPerson(r))) parts.push(part = { titles: [], people: [] })
    if (isPerson(r)) part.people.push(r)
    else part.titles.push(r)
  }

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-border/50 space-y-3">
        <div className="relative max-w-2xl">
          <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            placeholder="Search movies, TV shows, anime, people..."
            value={query}
            onChange={(e) => { setQuery(e.target.value); sessionStorage.setItem('search:query', e.target.value) }}
            className="pl-9 h-10 text-sm"
            autoFocus
            aria-label="Search"
          />
        </div>

        {/* Tabs */}
        <TabButtons
          options={TABS}
          value={tab}
          onChange={(value) => { setTab(value); sessionStorage.setItem('search:tab', value) }}
          className="px-1 pt-1"
        />
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="p-4">
          {!apiKey ? (
            <EmptyState
              icon={SearchIcon}
              title="No API key configured"
              description="Add your TMDb API key in Settings to search for movies and TV shows."
            />
          ) : !wanted ? (
            <EmptyState
              icon={SearchIcon}
              title="Search for anything"
              description="Find movies, TV shows, anime, and people by name. Press Ctrl+K on any page to jump to a title in your library."
            />
          ) : wanted !== term || (pages.page === 0 && !pages.error) ? (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
              {Array.from({ length: 12 }, (_, i) => <MediaCardSkeleton key={i} />)}
            </div>
          ) : pages.items.length > 0 ? (
            <div className="space-y-8">
              {parts.map(({ titles, people }, i) => (
                <Fragment key={i}>
                  {titles.length > 0 && (
                    <PosterGrid items={titles} cardWidth={150} stretch>
                      {(item) => <MediaCard key={`${item.media_type}:${item.id}`} item={item} backLabel="Search" />}
                    </PosterGrid>
                  )}

                  {people.length > 0 && (
                    <section>
                      {tab === 'all' && (
                        <h3 className="text-sm font-semibold text-muted-foreground mb-3">People</h3>
                      )}
                      <div className="flex flex-wrap gap-3">
                        {people.map((p) => <PersonCard key={p.id} person={p} />)}
                      </div>
                    </section>
                  )}
                </Fragment>
              ))}

              <LoadMore pages={pages} shown={pages.items.length} />
            </div>
          ) : pages.error ? (
            <EmptyState
              icon={SearchIcon}
              title="Something went wrong"
              description={pages.error}
              action={<LoadMore pages={pages} shown={0} />}
            />
          ) : pages.page < pages.totalPages ? (
            <EmptyState
              icon={SearchIcon}
              title="No matches so far"
              description={`There are more results for "${term}" to look through.`}
              action={<LoadMore pages={pages} shown={0} />}
            />
          ) : (
            <EmptyState
              icon={SearchIcon}
              title="No results found"
              description={`No results for "${term}". Try a different search term.`}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function PersonCard({ person }: { person: TMDbPerson }) {
  const navigate = useNavigate()
  const knownFor = (person.known_for ?? [])
    .map((k) => k.title || k.name)
    .filter(Boolean)
    .slice(0, 2)
    .join(', ')

  return (
    <button
      className="flex items-center gap-3 rounded-lg bg-card border border-border/50 p-3 w-52 text-left hover:border-border hover:bg-secondary/50 transition-colors cursor-pointer"
      onClick={() => navigate(`/person/${person.id}`, { state: { backLabel: 'Search' } })}
    >
      <div className="h-10 w-10 rounded-full overflow-hidden bg-secondary flex-shrink-0">
        {person.profile_path ? (
          <img src={profileUrl(person.profile_path)} alt="" className="w-full h-full object-cover" loading="lazy" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">
            {person.name.slice(0, 2).toUpperCase()}
          </div>
        )}
      </div>
      <div className="min-w-0">
        <p className="text-sm font-medium truncate">{person.name}</p>
        <p className="text-xs text-muted-foreground truncate">{person.known_for_department}</p>
        {/* The titles TMDb thinks they're best known for - far more identifying
            than a bare department when several people share a name. */}
        {knownFor && <p className="text-[11px] text-muted-foreground truncate" title={knownFor}>{knownFor}</p>}
      </div>
    </button>
  )
}
