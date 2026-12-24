import { useEffect, useMemo, useState } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { ArrowLeft, Cake, Cross, MapPin, Eye, Search, Film, SearchX } from 'lucide-react'
import { isSeen } from '../lib/mediaStats'
import { useStore } from '../lib/store'
import { getPerson } from '../lib/tmdb'
import { cn, profileUrl, fmtDate, ageInYears } from '../lib/utils'
import {
  ACTING, buildPersonCredits, creditRoleLabel, creditToSearchResult, filterCredits,
  sortDepartments, type CreditMediaType, type CreditSort,
} from '../lib/credits'
import { Button } from '../components/ui/button'
import { Badge } from '../components/ui/badge'
import { Input } from '../components/ui/input'
import { ScrollArea } from '../components/ui/scroll-area'
import { Skeleton } from '../components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { EmptyState } from '../components/shared/EmptyState'
import { MediaCard } from '../components/shared/MediaCard'
import { PosterGrid } from '../components/shared/PosterGrid'
import { ExternalLinks } from '../components/shared/ExternalLinks'
import { TabButtons } from '../components/shared/TabButtons'
import type { TMDbPersonDetails } from '../types'

const SORT_LABELS: Record<CreditSort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  rating: 'Highest rated',
  popularity: 'Most popular',
  title: 'Title (A-Z)',
}

export function Person() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const rawBack = (location.state as { backLabel?: string } | null)?.backLabel
  const backLabel = rawBack ? `Back to ${rawBack}` : 'Back'

  const [person, setPerson] = useState<TMDbPersonDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [expanded, setExpanded] = useState(false)

  // Filmography controls
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState<string | 'all'>('all')
  const [mediaType, setMediaType] = useState<CreditMediaType | 'all'>('all')
  const [sort, setSort] = useState<CreditSort>('newest')
  const [onlySeen, setOnlySeen] = useState(false)

  useEffect(() => {
    let cancelled = false
    setPerson(null); setError(null)
    setExpanded(false)
    setSearch(''); setDepartment('all'); setMediaType('all'); setSort('newest'); setOnlySeen(false)
    getPerson(Number(id))
      .then((data) => { if (!cancelled) setPerson(data) })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [id, attempt])

  const credits = useMemo(() => buildPersonCredits(person), [person])
  const departments = useMemo(
    () => sortDepartments([...new Set(credits.flatMap((c) => c.departments))]),
    [credits]
  )
  const library = useStore(s => s.library)
  const seen = useMemo(
    () => credits.filter((c) => (c.mediaType === 'movie' ? ['movie'] : ['tv', 'anime'])
      .some((type) => library[`${type}:${c.id}`] && isSeen(library[`${type}:${c.id}`]))),
    [credits, library]
  )
  const shown = useMemo(
    () => filterCredits(onlySeen ? seen : credits, { search, department, mediaType, sort }),
    [credits, seen, onlySeen, search, department, mediaType, sort]
  )

  if (error) return (
    <div className="flex flex-col items-center justify-center h-full gap-4">
      <p className="text-muted-foreground">{error}</p>
      <div className="flex gap-2">
        <Button onClick={() => navigate(-1)} variant="outline"><ArrowLeft className="h-4 w-4 mr-2" /> Go Back</Button>
        <Button onClick={() => setAttempt((n) => n + 1)}>Try Again</Button>
      </div>
    </div>
  )

  if (!person) return <PersonSkeleton />

  const bio = person.biography ?? ''
  const bioShort = bio.length > 400

  // Age counts up to today while they're alive, and freezes at the deathday
  // once TMDb has one.
  const age = ageInYears(person.birthday, person.deathday)
  const movieCount = credits.filter((c) => c.mediaType === 'movie').length
  const showCount = credits.filter((c) => c.mediaType === 'tv').length

  return (
    <ScrollArea className="h-full">
      <div className="view-container p-6 max-w-5xl mx-auto">
        <Button
          variant="ghost"
          size="sm"
          className="mb-6 gap-1.5 text-muted-foreground hover:text-foreground"
          onClick={() => navigate(-1)}
        >
          <ArrowLeft className="h-4 w-4" /> {backLabel}
        </Button>

        <div className="flex flex-col sm:flex-row gap-6">
          {/* Profile photo */}
          <div className="flex-shrink-0">
            {person.profile_path ? (
              <img
                src={profileUrl(person.profile_path)}
                alt={person.name}
                className="w-36 h-52 object-cover rounded-xl shadow-lg ring-2 ring-border"
              />
            ) : (
              <div className="w-36 h-52 rounded-xl bg-secondary ring-2 ring-border flex items-center justify-center text-muted-foreground text-lg font-medium">
                {person.name.slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>

          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-serif text-3xl font-normal">{person.name}</h1>
              {person.known_for_department && (
                <Badge variant="secondary" className="text-xs">{person.known_for_department}</Badge>
              )}
              {person.deathday && <Badge variant="outline" className="text-xs">Deceased</Badge>}
            </div>
            {credits.length > 0 && (
              <p className="text-sm text-muted-foreground mt-1">
                {seen.length > 0 ? `You've seen ${seen.length}` : "You haven't seen any"} of their {credits.length} {credits.length === 1 ? 'title' : 'titles'}
              </p>
            )}

            <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-2.5 text-sm text-muted-foreground">
              {person.birthday && (
                <span className="flex items-center gap-1.5">
                  <Cake className="h-3.5 w-3.5 flex-shrink-0" />
                  {fmtDate(person.birthday, 'MMMM d, yyyy')}
                  {age != null && !person.deathday && <span className="text-muted-foreground/70">(age {age})</span>}
                </span>
              )}
              {person.deathday && (
                <span className="flex items-center gap-1.5">
                  <Cross className="h-3.5 w-3.5 flex-shrink-0" />
                  {fmtDate(person.deathday, 'MMMM d, yyyy')}
                  {age != null && <span className="text-muted-foreground/70">(aged {age})</span>}
                </span>
              )}
              {person.place_of_birth && (
                <span className="flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 flex-shrink-0" />
                  {person.place_of_birth}
                </span>
              )}
              {credits.length > 0 && (
                <span className="flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 flex-shrink-0" />
                  {movieCount > 0 && `${movieCount} ${movieCount === 1 ? 'film' : 'films'}`}
                  {movieCount > 0 && showCount > 0 && ', '}
                  {showCount > 0 && `${showCount} ${showCount === 1 ? 'show' : 'shows'}`}
                </span>
              )}
            </div>

            <ExternalLinks
              path={`person/${person.id}`}
              homepage={person.homepage}
              imdbId={person.imdb_id ?? person.external_ids?.imdb_id}
              ids={person.external_ids}
            />

            {bio && (
              <div className="mt-4">
                <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-line">
                  {bioShort && !expanded ? bio.slice(0, 400).trimEnd() + '...' : bio}
                </p>
                {bioShort && (
                  <button
                    onClick={() => setExpanded(!expanded)}
                    aria-expanded={expanded}
                    className="text-xs text-primary mt-1 hover:underline cursor-pointer"
                  >
                    {expanded ? 'Show less' : 'Read more'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Filmography */}
        {credits.length > 0 && (
          <section className="mt-10">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <h2 className="font-semibold text-sm mr-1">
                Filmography <span className="text-muted-foreground font-normal">{credits.length}</span>
              </h2>
              <div className="relative flex-1 min-w-40">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search titles and roles..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 h-8 w-full text-sm"
                  aria-label="Search filmography"
                />
              </div>
              <Select value={mediaType} onValueChange={(v) => setMediaType(v as CreditMediaType | 'all')}>
                <SelectTrigger className="h-8 w-28 text-xs" aria-label="Filter by media type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All media</SelectItem>
                  <SelectItem value="movie">Movies</SelectItem>
                  <SelectItem value="tv">TV shows</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sort} onValueChange={(v) => setSort(v as CreditSort)}>
                <SelectTrigger className="h-8 w-36 text-xs" aria-label="Sort filmography">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SORT_LABELS) as CreditSort[]).map((key) => (
                    <SelectItem key={key} value={key}>{SORT_LABELS[key]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {seen.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn('h-8 gap-1.5', onlySeen ? 'border-primary/40 bg-primary/10 text-primary hover:text-primary' : 'text-muted-foreground')}
                  aria-pressed={onlySeen}
                  onClick={() => setOnlySeen(!onlySeen)}
                >
                  <Eye className="h-3.5 w-3.5" /> Seen
                </Button>
              )}
            </div>

            {/* Department tabs - only the ones this person actually has credits in */}
            {departments.length > 1 && (
              <TabButtons
                small
                options={['all', ...departments].map((dep) => ({
                  value: dep,
                  label: dep === 'all' ? 'All' : dep === ACTING ? 'Acting' : dep,
                  count: dep === 'all'
                    ? credits.length
                    : credits.filter((c) => c.departments.includes(dep)).length,
                }))}
                value={department}
                onChange={setDepartment}
                className="mb-4"
              />
            )}

            {shown.length === 0 ? (
              <EmptyState
                icon={SearchX}
                title="No matching credits"
                description="Try a different search term or clear the filters."
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => { setSearch(''); setDepartment('all'); setMediaType('all'); setOnlySeen(false) }}
                  >
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <PosterGrid items={shown} cardWidth={120} stretch>
                {(credit) => (
                  <MediaCard
                    key={credit.key}
                    item={creditToSearchResult(credit)}
                    backLabel={person.name}
                    subtitle={creditRoleLabel(credit)}
                  />
                )}
              </PosterGrid>
            )}
          </section>
        )}
      </div>
    </ScrollArea>
  )
}

function PersonSkeleton() {
  return (
    <div className="p-6 max-w-5xl mx-auto space-y-4">
      <Skeleton className="h-8 w-20" />
      <div className="flex gap-6">
        <Skeleton className="w-36 h-52 rounded-xl flex-shrink-0" />
        <div className="flex-1 space-y-3">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
      <div className="pt-6 space-y-3">
        <Skeleton className="h-8 w-full" />
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}>
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="w-full aspect-[2/3] rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  )
}
