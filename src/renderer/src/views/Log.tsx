import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Clock, Trash2, Star, Search, CheckSquare, Square, X, Filter, Edit2, Repeat2, CalendarDays, Grid, List as ListIcon, MessageSquare, Tv, MonitorPlay, Film, Tag, Plus, Check, ListPlus, ArrowUpDown, Clapperboard, Calendar as CalendarIcon } from 'lucide-react'
import { useStore } from '../lib/store'
import {
  cn, posterUrl, dayKey, episodeLabel, fmtDate, fmtRating, fmtRelative, fmtRuntime, timePattern, normalizeTag,
  readChoice, GENRE_NAMES, effectiveRating
} from '../lib/utils'
import { playMinutes } from '../lib/mediaStats'
import { playsOf } from '../lib/plays'
import { EmptyState } from '../components/shared/EmptyState'
import { useVisibleCount } from '../components/shared/LoadMore'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { ScrollArea } from '../components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover'
import { DatePicker } from '../components/ui/date-picker'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'
import { format, startOfWeek } from 'date-fns'
import { toast } from 'sonner'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { LogEntryModal } from '../components/shared/LogEntryModal'
import { RatingInput } from '../components/shared/RatingInput'
import type { LibraryEntry, WatchHistoryEntry, CustomList, RatingSystem, TimeFormat, LogGroupBy } from '../types'

// Section header label for a play, given the chosen grouping granularity. The
// returned string is also used as the group key, so it must be unique per
// bucket (each granularity's format embeds the year, week the week-start date).
function logGroupLabel(ts: number, groupBy: LogGroupBy): string {
  const d = new Date(ts)
  switch (groupBy) {
    case 'day': return format(d, 'EEEE, MMMM d, yyyy')
    case 'week': return `Week of ${format(startOfWeek(d), 'MMM d, yyyy')}`
    case 'year': return format(d, 'yyyy')
    case 'month':
    default: return format(d, 'MMMM yyyy')
  }
}

// Per-section tallies for a Watch Log header: how many movie plays, how many
// episode plays, and the total runtime watched in that bucket. Runtime is read
// synchronously via playMinutes - the exact per-episode runtime where a Detail
// visit has filled it in, otherwise the show's average episode runtime (or the
// movie runtime). Show-level plays (no episodeKey, not a movie) don't occur in
// practice and fall into neither tally.
function logGroupStats(
  entries: WatchHistoryEntry[],
  library: Record<string, LibraryEntry>,
): { movieCount: number; episodeCount: number; watchedRuntime: number } {
  let movieCount = 0, episodeCount = 0, watchedRuntime = 0
  for (const h of entries) {
    const lib = library[h.mediaId]
    if (h.episodeKey) {
      episodeCount++
      watchedRuntime += playMinutes(lib, h.episodeKey)
    } else if (lib?.mediaType === 'movie') {
      movieCount++
      watchedRuntime += playMinutes(lib)
    }
  }
  return { movieCount, episodeCount, watchedRuntime }
}

// The stats breakdown shown beside a Watch Log section header in place of the
// plain entry count. Only used for month-or-finer buckets (see showGroupStats);
// coarser groupings hold too much of too many kinds to read at a glance.
const LogGroupStats = React.memo(function LogGroupStats({
  entries, library,
}: { entries: WatchHistoryEntry[]; library: Record<string, LibraryEntry> }) {
  const { movieCount, episodeCount, watchedRuntime } = useMemo(
    () => logGroupStats(entries, library),
    [entries, library],
  )
  const parts: React.ReactNode[] = []
  if (movieCount > 0) parts.push(
    <span key="m" className="inline-flex items-center gap-1">
      <Film className="h-3 w-3" />{movieCount} movie{movieCount !== 1 ? 's' : ''}
    </span>
  )
  if (episodeCount > 0) parts.push(
    <span key="e" className="inline-flex items-center gap-1">
      <MonitorPlay className="h-3 w-3" />{episodeCount} episode{episodeCount !== 1 ? 's' : ''}
    </span>
  )
  if (watchedRuntime > 0) parts.push(
    <span key="r" className="inline-flex items-center gap-1">
      <Clock className="h-3 w-3" />{fmtRuntime(watchedRuntime)}
    </span>
  )
  // Nothing to tally (e.g. only show-level plays with no stored runtime): keep the
  // old count so the header never goes blank.
  if (parts.length === 0) {
    return <span className="text-muted-foreground">({entries.length})</span>
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-normal normal-case tracking-normal text-muted-foreground">
      {parts}
    </span>
  )
})

type ViewMode = 'grid' | 'list'
type SortOrder = 'newest' | 'oldest' | 'rating_desc' | 'rating_asc'

interface LogFilters {
  query: string
  mediaFilter: 'all' | 'movie' | 'tv' | 'anime' | 'episode'
  sortOrder: SortOrder
  rewatchFilter: 'all' | 'first' | 'rewatch'
  ratingFilter: 'all' | 'rated' | 'unrated' | `=${number}`
  yearFilter: string
  genreFilter: string
  tagFilter: string
  dateFrom: string
  dateTo: string
  decade: number | null      // only set by a link from the Stats page
}

const NO_FILTERS: LogFilters = {
  query: '', mediaFilter: 'all', sortOrder: 'newest', rewatchFilter: 'all', ratingFilter: 'all',
  yearFilter: 'all', genreFilter: 'all', tagFilter: 'all', dateFrom: '', dateTo: '', decade: null,
}

const FILTERS_LS_KEY = 'cinemate-log-filters'
const VIEW_LS_KEY = 'cinemate-log-view'
// What a link from the Stats page can carry in the address.
const LINK_PARAMS = ['mediaFilter', 'sortOrder', 'rating', 'year', 'genre', 'dateFrom', 'dateTo', 'decade']

function linkFilters(params: URLSearchParams): LogFilters {
  const rating = params.get('rating')
  const decade = params.get('decade')
  return {
    ...NO_FILTERS,
    mediaFilter: (params.get('mediaFilter') as LogFilters['mediaFilter']) ?? 'all',
    sortOrder: (params.get('sortOrder') as SortOrder) ?? 'newest',
    ratingFilter: rating ? `=${Number(rating)}` : 'all',
    yearFilter: params.get('year') ?? 'all',
    genreFilter: params.get('genre') ?? 'all',
    dateFrom: params.get('dateFrom') ?? '',
    dateTo: params.get('dateTo') ?? '',
    decade: decade ? Number(decade) : null,
  }
}

function savedFilters(maxRating: number): LogFilters {
  try {
    const saved: LogFilters = { ...NO_FILTERS, ...JSON.parse(localStorage.getItem(FILTERS_LS_KEY) ?? '{}') }
    // Saved while rating out of 10: nothing can match it on the 5 star scale.
    return Number(saved.ratingFilter.slice(1)) > maxRating ? { ...saved, ratingFilter: 'all' } : saved
  } catch {
    return NO_FILTERS
  }
}

const plural = (n: number): string => (n === 1 ? 'entry' : 'entries')

export function Log() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const episodeKeyParam = searchParams.get('episodeKey')
  const mediaIdParam = searchParams.get('mediaId')
  const dateParam = searchParams.get('date')
  const monthDayParam = searchParams.get('monthDay')
  const watchHistory = useStore(s => s.watchHistory)
  const library = useStore(s => s.library)
  const settings = useStore(s => s.settings)
  const removeHistory = useStore(s => s.removeHistory)
  const bulkRemoveHistory = useStore(s => s.bulkRemoveHistory)
  const repairOrphans = useStore(s => s.repairOrphans)
  const lists = useStore(s => s.lists)

  // Heal any history entries whose library entry is missing (e.g., logged in
  // a previous session before the init-time repair had run, or before this
  // self-heal existed). The ref guard prevents re-runs if TMDb 404s a
  // tombstoned id and the entry stays orphaned after a repair pass.
  const orphansRepairedRef = useRef(false)
  useEffect(() => {
    if (orphansRepairedRef.current) return
    const hasOrphan = watchHistory.some(h => !library[h.mediaId])
    if (hasOrphan) {
      orphansRepairedRef.current = true
      repairOrphans().catch(() => { /* best-effort */ })
    }
  }, [watchHistory, library, repairOrphans])

  const maxRating = settings.ratingSystem === '5star' ? 5 : 10
  const [ownFilters, setOwnFilters] = useState(() => savedFilters(maxRating))
  const linked = LINK_PARAMS.some((k) => searchParams.has(k))
  const filters = useMemo(() => linked ? linkFilters(searchParams) : ownFilters, [linked, searchParams, ownFilters])
  const {
    query, mediaFilter, sortOrder, rewatchFilter, ratingFilter, yearFilter, genreFilter, tagFilter, dateFrom, dateTo, decade
  } = filters
  // Changing a filter by hand makes what is on screen the user's own, to come back to next time.
  const setFilter = (patch: Partial<LogFilters>) => {
    const next = { ...filters, ...patch }
    setOwnFilters(next)
    // Bulk actions must not reach entries that are no longer on screen.
    if (Object.keys(patch).some((k) => k !== 'sortOrder')) setSelected(new Set())
    localStorage.setItem(FILTERS_LS_KEY, JSON.stringify(next))
    if (linked) setSearchParams({}, { replace: true })
  }

  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [confirmBulk, setConfirmBulk] = useState(false)
  const [editingEntry, setEditingEntry] = useState<WatchHistoryEntry | null>(null)
  const [view, setView] = useState<ViewMode>(() => readChoice(VIEW_LS_KEY, ['grid', 'list'], 'list'))

  useEffect(() => { localStorage.setItem(VIEW_LS_KEY, view) }, [view])

  // Derive available year options from history
  const availableYears = useMemo(() => {
    const years = new Set<number>()
    for (const h of watchHistory) {
      years.add(new Date(h.watchedAt).getFullYear())
    }
    return Array.from(years).sort((a, b) => b - a)
  }, [watchHistory])

  // Derive available genres from library entries referenced in history
  const availableGenres = useMemo(() => {
    const counts: Record<number, number> = {}
    for (const h of watchHistory) {
      const lib = library[h.mediaId]
      for (const gid of (lib?.genreIds ?? [])) {
        counts[gid] = (counts[gid] ?? 0) + 1
      }
    }
    return Object.entries(counts)
      .map(([id, count]) => ({ id: Number(id), name: GENRE_NAMES[Number(id)], count }))
      .filter((g) => g.name)
      .sort((a, b) => b.count - a.count)
  }, [watchHistory, library])

  // Derive available tags (with usage counts) from history entries
  const availableTags = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const h of watchHistory) {
      for (const t of (h.tags ?? [])) counts[t] = (counts[t] ?? 0) + 1
    }
    return Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [watchHistory])

  const filtered = useMemo(() => {
    // The history is kept newest first.
    if (episodeKeyParam && mediaIdParam) return [...playsOf(watchHistory, `${mediaIdParam}::${episodeKeyParam}`)]
    if (dateParam) return watchHistory.filter((h) => dayKey(h.watchedAt) === dateParam)
    if (monthDayParam) return watchHistory.filter((h) => dayKey(h.watchedAt).slice(5) === monthDayParam)

    let items = [...watchHistory]

    if (query.trim()) {
      const q = query.toLowerCase()
      items = items.filter((h) => {
        const lib = library[h.mediaId]
        return (
          (lib?.title ?? h.mediaId).toLowerCase().includes(q) ||
          (h.episodeTitle ?? '').toLowerCase().includes(q) ||
          (h.note ?? '').toLowerCase().includes(q)
        )
      })
    }

    if (mediaFilter === 'episode') {
      items = items.filter((h) => !!h.episodeKey)
    } else if (mediaFilter === 'movie') {
      items = items.filter((h) => {
        const lib = library[h.mediaId]
        return lib?.mediaType === 'movie' && !h.episodeKey
      })
    } else if (mediaFilter !== 'all') {
      // For 'tv' / 'anime', include both episode plays and any other entries
      // whose library mediaType matches - clicking "Anime" in the pie chart
      // should surface anime episode watches too, not just non-episode plays.
      items = items.filter((h) => library[h.mediaId]?.mediaType === mediaFilter)
    }

    if (rewatchFilter === 'first') items = items.filter((h) => !h.isRewatch)
    else if (rewatchFilter === 'rewatch') items = items.filter((h) => !!h.isRewatch)

    const ratingOf = (h: WatchHistoryEntry) => effectiveRating(library[h.mediaId], h.episodeKey)

    if (ratingFilter === 'rated') items = items.filter((h) => ratingOf(h) != null)
    else if (ratingFilter === 'unrated') items = items.filter((h) => ratingOf(h) == null)
    else if (typeof ratingFilter === 'string' && ratingFilter.startsWith('=')) {
      const exact = Number(ratingFilter.slice(1))
      if (!Number.isNaN(exact)) {
        items = items.filter((h) => {
          const r = ratingOf(h)
          return r != null && Math.round(r) === exact
        })
      }
    }

    if (yearFilter !== 'all') {
      const yr = Number(yearFilter)
      items = items.filter((h) => new Date(h.watchedAt).getFullYear() === yr)
    }

    if (decade != null) {
      items = items.filter((h) => {
        const ry = library[h.mediaId]?.releaseYear
        return ry != null && Math.floor(ry / 10) * 10 === decade
      })
    }

    if (dateFrom) {
      const from = new Date(dateFrom + 'T00:00:00').getTime()
      items = items.filter((h) => h.watchedAt >= from)
    }
    if (dateTo) {
      const to = new Date(dateTo + 'T23:59:59').getTime()
      items = items.filter((h) => h.watchedAt <= to)
    }

    if (genreFilter !== 'all') {
      const gid = Number(genreFilter)
      items = items.filter((h) => (library[h.mediaId]?.genreIds ?? []).includes(gid))
    }

    if (tagFilter === '__tagged__') {
      items = items.filter((h) => (h.tags?.length ?? 0) > 0)
    } else if (tagFilter === '__untagged__') {
      items = items.filter((h) => (h.tags?.length ?? 0) === 0)
    } else if (tagFilter !== 'all') {
      items = items.filter((h) => (h.tags ?? []).includes(tagFilter))
    }

    items.sort((a, b) => {
      if (sortOrder === 'newest') return b.watchedAt - a.watchedAt
      if (sortOrder === 'oldest') return a.watchedAt - b.watchedAt
      if (sortOrder === 'rating_desc') return (ratingOf(b) ?? -1) - (ratingOf(a) ?? -1)
      if (sortOrder === 'rating_asc') return (ratingOf(a) ?? 99) - (ratingOf(b) ?? 99)
      return 0
    })

    return items
  }, [watchHistory, library, filters, episodeKeyParam, mediaIdParam, dateParam, monthDayParam])

  // Named by the filters, not by `filtered`: that changes with every edit of a play,
  // which would fold the list back to its first part.
  const listed = JSON.stringify([filters, episodeKeyParam, mediaIdParam, dateParam, monthDayParam, view])
  const [visibleCount, listEnd] = useVisibleCount(filtered.length, listed)
  const pageRef = useRef<HTMLDivElement>(null)
  useEffect(() => { pageRef.current?.scrollIntoView() }, [listed])   // another choice starts from the top

  // Each group whole, so that its totals are right even where the drawn part ends inside
  // it, and with how many of its entries are drawn.
  const grouped = useMemo<Array<{ label: string; entries: WatchHistoryEntry[]; shown: number }>>(() => {
    const groupBy = settings.logGroupBy ?? 'month'
    // Grouping only makes sense in chronological order; for rating sorts (or when
    // grouping is turned off) fall back to a single unlabelled section.
    if ((sortOrder !== 'newest' && sortOrder !== 'oldest') || groupBy === 'none') {
      return [{ label: '', entries: filtered, shown: visibleCount }]
    }
    const groups: Array<{ label: string; entries: WatchHistoryEntry[]; shown: number }> = []
    for (const [i, h] of filtered.entries()) {
      const label = logGroupLabel(h.watchedAt, groupBy)
      const last = groups[groups.length - 1]
      if (last?.label === label) last.entries.push(h)
      else if (i >= visibleCount) break
      else groups.push({ label, entries: [h], shown: visibleCount - i })
    }
    return groups
  }, [filtered, visibleCount, sortOrder, settings.logGroupBy])

  // The header stats breakdown is only legible for month-or-finer buckets; year
  // (and the unlabelled single section for "none"/rating sorts) keep the plain count.
  const logGroupBy = settings.logGroupBy ?? 'month'
  const showGroupStats = logGroupBy === 'day' || logGroupBy === 'week' || logGroupBy === 'month'

  // The actual entry objects behind the selected ids - needed by the bulk-action
  // bar to compute the tag union and the set of media to add to lists.
  const selectedEntries = useMemo(
    () => watchHistory.filter((h) => selected.has(h.id)),
    [watchHistory, selected]
  )

  const allSelected = filtered.length > 0 && filtered.every((h) => selected.has(h.id))
  const toggleSelectAll = () => setSelected(new Set(allSelected ? [] : filtered.map((h) => h.id)))

  // Stable per-row callbacks so memoized LogRow/LogCard only re-render the one
  // entry whose data actually changed (e.g. after an edit), not the whole list.
  const selectEntry = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }, [])
  const editEntry = useCallback((h: WatchHistoryEntry) => setEditingEntry(h), [])
  const requestDelete = useCallback((id: string) => setConfirmDelete(id), [])
  const goToDetail = useCallback((lib: LibraryEntry | undefined) => {
    if (lib) navigate(`/detail/${lib.mediaType}/${lib.tmdbId}`, { state: { backLabel: 'Watch Log' } })
  }, [navigate])

  const handleDelete = async (id: string) => {
    await removeHistory(id)
    toast.success('Entry removed')
    setConfirmDelete(null)
  }

  const handleBulkDelete = async () => {
    await bulkRemoveHistory(Array.from(selected))
    toast.success(`Removed ${selected.size} ${plural(selected.size)}`)
    setSelected(new Set())
    setSelectMode(false)
    setConfirmBulk(false)
  }

  const exitSelectMode = () => {
    setSelectMode(false)
    setSelected(new Set())
    setConfirmBulk(false)
  }

  const hasFilters = (Object.keys(NO_FILTERS) as Array<keyof LogFilters>).some((k) => filters[k] !== NO_FILTERS[k])

  if (watchHistory.length === 0) {
    return (
      <div className="h-full flex items-center justify-center">
        <EmptyState
          icon={Clock}
          title="No watch history yet"
          description="Start watching and logging movies and episodes to see them here."
        />
      </div>
    )
  }

  return (
    <>
    <ScrollArea className="h-full">
      <div ref={pageRef} className="view-container p-4 w-full">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <div className="flex-1 min-w-0">
            <h1 className="font-serif text-xl font-normal">Watch Log</h1>
            <p role="status" className="text-xs text-muted-foreground mt-0.5">
              {filtered.length !== watchHistory.length
                ? `${filtered.length} of ${watchHistory.length} entries`
                : `${watchHistory.length} ${plural(watchHistory.length)}`}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {selectMode ? (
              <>
                <span className="text-xs text-muted-foreground">{selected.size} selected</span>
                <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={exitSelectMode}>
                  <X className="h-3.5 w-3.5" /> Done
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => setSelectMode(true)}>
                  <CheckSquare className="h-3.5 w-3.5" /> Multi Select
                </Button>
                <div className="flex items-center gap-1">
                  <Button size="icon-sm" variant={view === 'grid' ? 'default' : 'ghost'} onClick={() => setView('grid')} aria-label="Grid view" aria-pressed={view === 'grid'}>
                    <Grid className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="icon-sm" variant={view === 'list' ? 'default' : 'ghost'} onClick={() => setView('list')} aria-label="List view" aria-pressed={view === 'list'}>
                    <ListIcon className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>

        {episodeKeyParam && (
          <FilterBanner onClear={() => navigate('/log')}>
            Showing plays for: {filtered[0]?.episodeTitle ?? episodeLabel(episodeKeyParam)}
          </FilterBanner>
        )}
        {dateParam && (
          <FilterBanner onClear={() => navigate('/log')}>
            Showing entries for: {fmtDate(dateParam, 'EEEE, MMMM d, yyyy')}
          </FilterBanner>
        )}
        {monthDayParam && (
          <FilterBanner onClear={() => navigate('/log')}>
            Showing entries for {fmtDate(`2024-${monthDayParam}`, 'MMMM d')} across all years
          </FilterBanner>
        )}
        {decade != null && (
          <FilterBanner onClear={() => setFilter({ decade: null })}>
            Showing entries released in the {decade}s
          </FilterBanner>
        )}

        {/* Filters */}
        {!episodeKeyParam && !dateParam && !monthDayParam && (
          <div className="space-y-2 mb-6">
            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-40">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                <Input
                  placeholder="Search title, episode, note..."
                  value={query}
                  onChange={(e) => setFilter({ query: e.target.value })}
                  className="pl-8 h-8 text-sm"
                  aria-label="Search the watch log"
                />
              </div>
              <Select value={mediaFilter} onValueChange={(v) => setFilter({ mediaFilter: v as LogFilters['mediaFilter'] })}>
                <SelectTrigger className="w-32 h-8 text-xs" aria-label="Type">
                  <Filter className="h-3 w-3 mr-1 opacity-60" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="movie">Movies</SelectItem>
                  <SelectItem value="episode">Episodes</SelectItem>
                  <SelectItem value="tv">TV Shows</SelectItem>
                  <SelectItem value="anime">Anime</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sortOrder} onValueChange={(v) => setFilter({ sortOrder: v as SortOrder })}>
                <SelectTrigger className="w-40 h-8 text-xs" aria-label="Sort by">
                  <ArrowUpDown className="h-3 w-3 mr-1 opacity-60" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest">Newest first</SelectItem>
                  <SelectItem value="oldest">Oldest first</SelectItem>
                  <SelectItem value="rating_desc">Highest rated</SelectItem>
                  <SelectItem value="rating_asc">Lowest rated</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={rewatchFilter} onValueChange={(v) => setFilter({ rewatchFilter: v as LogFilters['rewatchFilter'] })}>
                <SelectTrigger className="w-32 h-8 text-xs" aria-label="First watches or rewatches">
                  <Repeat2 className="h-3 w-3 mr-1 opacity-60" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All watches</SelectItem>
                  <SelectItem value="first">First watches</SelectItem>
                  <SelectItem value="rewatch">Rewatches</SelectItem>
                </SelectContent>
              </Select>
              <Select value={ratingFilter} onValueChange={(v) => setFilter({ ratingFilter: v as LogFilters['ratingFilter'] })}>
                <SelectTrigger className="w-32 h-8 text-xs" aria-label="Rating">
                  <Star className="h-3 w-3 mr-1 opacity-60" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any rating</SelectItem>
                  <SelectItem value="rated">Is rated</SelectItem>
                  <SelectItem value="unrated">Unrated</SelectItem>
                  {Array.from({ length: maxRating }, (_, i) => maxRating - i).map((n) => (
                    <SelectItem key={n} value={`=${n}`}>
                      {n} {n === 1 ? 'star' : 'stars'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {availableYears.length > 1 && (
                <Select value={yearFilter} onValueChange={(v) => setFilter({ yearFilter: v })}>
                  <SelectTrigger className="w-28 h-8 text-xs" aria-label="Year watched">
                    <CalendarIcon className="h-3 w-3 mr-1 opacity-60" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All years</SelectItem>
                    {availableYears.map((y) => (
                      <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {availableGenres.length > 0 && (
                <Select value={genreFilter} onValueChange={(v) => setFilter({ genreFilter: v })}>
                  <SelectTrigger className="w-32 h-8 text-xs" aria-label="Genre">
                    <Clapperboard className="h-3 w-3 mr-1 opacity-60" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All genres</SelectItem>
                    {availableGenres.map((g) => (
                      <SelectItem key={g.id} value={String(g.id)}>{g.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Select value={tagFilter} onValueChange={(v) => setFilter({ tagFilter: v })}>
                <SelectTrigger className="w-32 h-8 text-xs" aria-label="Tag">
                  <Tag className="h-3 w-3 mr-1 opacity-60" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All tags</SelectItem>
                  <SelectItem value="__tagged__">Tagged</SelectItem>
                  <SelectItem value="__untagged__">Untagged</SelectItem>
                  {availableTags.map((t) => (
                    <SelectItem key={t.name} value={t.name}>{t.name} ({t.count})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="flex items-center gap-2">
                <CalendarDays className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                <DatePicker
                  value={dateFrom}
                  onChange={(day) => setFilter({ dateFrom: day })}
                  maxDate={dateTo ? new Date(dateTo + 'T12:00:00') : new Date()}
                  placeholder="Start date"
                />
                <span className="text-muted-foreground text-xs select-none">to</span>
                <DatePicker
                  value={dateTo}
                  onChange={(day) => setFilter({ dateTo: day })}
                  minDate={dateFrom ? new Date(dateFrom + 'T12:00:00') : undefined}
                  maxDate={new Date()}
                  placeholder="End date"
                />
                {(dateFrom || dateTo) && (
                  <button
                    onClick={() => setFilter({ dateFrom: '', dateTo: '' })}
                    aria-label="Clear dates"
                    className="h-5 w-5 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              {hasFilters && (
                <Button size="sm" variant="ghost" className="h-8 text-xs px-2 text-muted-foreground" onClick={() => setFilter(NO_FILTERS)}>
                  <X className="h-3 w-3 mr-1" /> Clear
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Bulk action bar */}
        {selectMode && filtered.length > 0 && (
          <BulkActionBar
            selectedEntries={selectedEntries}
            allCount={filtered.length}
            allSelected={allSelected}
            onToggleAll={toggleSelectAll}
            onDeleteRequest={() => setConfirmBulk(true)}
            ratingSystem={settings.ratingSystem}
            lists={lists}
          />
        )}

        {filtered.length === 0 ? (
          <EmptyState icon={Search} title="No results" description="Try adjusting your search or filters." />
        ) : (
          // Not space-y: for each play, that rule walks back through all plays before it.
          <div className="flex flex-col gap-8">
            {grouped.map(({ label, entries, shown }) => {
              const Item = view === 'grid' ? LogCard : LogRow
              // Groups are skipped whole, very long ones play by play. Never both: a play in a skipped
              // group only gets its real height once it is on screen, and moves everything below it.
              const long = entries.length > 500
              return (
                <section key={label} style={long ? undefined : offScreen(Math.min(shown, entries.length) * 96)}>
                  {label && (
                    <h2 className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 sticky top-0 bg-background py-1">
                      <span>{label}</span>
                      {showGroupStats
                        ? <LogGroupStats entries={entries} library={library} />
                        : <span className="text-muted-foreground">({entries.length})</span>}
                    </h2>
                  )}
                  <div
                    className={view === 'grid' ? 'grid gap-3' : 'space-y-2'}
                    style={view === 'grid' ? { gridTemplateColumns: 'repeat(auto-fill, 140px)' } : undefined}
                  >
                    {entries.slice(0, shown).map((h) => (
                      <Item
                        key={h.id}
                        entry={h}
                        libEntry={library[h.mediaId]}
                        ratingSystem={settings.ratingSystem}
                        timeFormat={settings.timeFormat}
                        selectMode={selectMode}
                        selected={selected.has(h.id)}
                        skip={long}
                        onSelect={selectEntry}
                        onNavigate={goToDetail}
                        onEdit={editEntry}
                        onDelete={requestDelete}
                      />
                    ))}
                  </div>
                </section>
              )
            })}
            {listEnd}
          </div>
        )}
      </div>

      {editingEntry && (
        <LogEntryModal
          open
          onClose={() => setEditingEntry(null)}
          mediaId={editingEntry.mediaId}
          mediaTitle={library[editingEntry.mediaId]?.title ?? editingEntry.mediaId}
          episodeKey={editingEntry.episodeKey}
          episodeTitle={editingEntry.episodeTitle}
          existingEntry={editingEntry}
        />
      )}
    </ScrollArea>

    <ConfirmDialog
      open={confirmDelete !== null}
      title="Remove this entry?"
      action="Remove"
      destructive
      onConfirm={() => { if (confirmDelete) void handleDelete(confirmDelete) }}
      onClose={() => setConfirmDelete(null)}
    >
      This play will be permanently removed from your watch history. This cannot be undone.
    </ConfirmDialog>

    <ConfirmDialog
      open={confirmBulk}
      title={`Remove ${selected.size} ${plural(selected.size)}?`}
      action={`Remove ${plural(selected.size)}`}
      destructive
      onConfirm={handleBulkDelete}
      onClose={() => setConfirmBulk(false)}
    >
      These plays will be permanently removed from your watch history. This cannot be undone.
    </ConfirmDialog>
    </>
  )
}

/** Says what a link narrowed the log down to, with a way out. */
function FilterBanner({ onClear, children }: { onClear: () => void; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 mb-4 px-3 py-2 rounded-lg bg-primary/10 border border-primary/20">
      <span className="text-xs text-primary flex-1 truncate">{children}</span>
      <Button size="sm" variant="ghost" className="h-6 text-xs px-2 flex-shrink-0" onClick={onClear}>
        <X className="h-3 w-3 mr-1" /> Clear
      </Button>
    </div>
  )
}

interface BulkActionBarProps {
  selectedEntries: WatchHistoryEntry[]
  allCount: number
  allSelected: boolean
  onToggleAll: () => void
  onDeleteRequest: () => void
  ratingSystem: RatingSystem
  lists: CustomList[]
}

// Toolbar shown in multi-select mode. Each action applies to every selected play
// at once: set/clear a rating, add/remove tags, add the entries to a list, flag
// rewatches, or delete. Backed by the store's bulk* actions, which preserve the
// object identity of untouched entries so only changed rows re-render.
function BulkActionBar({
  selectedEntries, allCount, allSelected, onToggleAll, onDeleteRequest, ratingSystem, lists,
}: BulkActionBarProps) {
  const watchHistory = useStore(s => s.watchHistory)
  const customTags = useStore(s => s.settings.customTags)
  const bulkSetHistoryRating = useStore(s => s.bulkSetHistoryRating)
  const bulkSetHistoryRewatch = useStore(s => s.bulkSetHistoryRewatch)
  const bulkUpdateHistoryTags = useStore(s => s.bulkUpdateHistoryTags)
  const addItemsToList = useStore(s => s.addItemsToList)
  const createListWith = useStore(s => s.createListWith)

  const count = selectedEntries.length
  const disabled = count === 0
  const ids = useMemo(() => selectedEntries.map(e => e.id), [selectedEntries])
  // Add each selected play to the list exactly as it is: an episode play becomes
  // an episode item ("libId::epKey"), a movie/show-level play becomes the title.
  const listItemIds = useMemo(
    () => Array.from(new Set(selectedEntries.map(e => e.episodeKey ? `${e.mediaId}::${e.episodeKey}` : e.mediaId))),
    [selectedEntries]
  )

  const [rateOpen, setRateOpen] = useState(false)
  const [rateValue, setRateValue] = useState<number | null>(null)
  const [tagInput, setTagInput] = useState('')
  const [listsOpen, setListsOpen] = useState(false)
  const [newListName, setNewListName] = useState('')
  const [rewatchOpen, setRewatchOpen] = useState(false)

  const selectedTagUnion = useMemo(() => {
    const set = new Set<string>()
    for (const e of selectedEntries) for (const t of (e.tags ?? [])) set.add(t)
    return Array.from(set).sort()
  }, [selectedEntries])

  const allKnownTags = useMemo(() => {
    const freq: Record<string, number> = {}
    for (const h of watchHistory) for (const t of (h.tags ?? [])) freq[t] = (freq[t] ?? 0) + 1
    const fromHistory = Object.keys(freq).sort((a, b) => freq[b] - freq[a])
    return Array.from(new Set([...(customTags ?? []), ...fromHistory]))
  }, [watchHistory, customTags])

  const tagSuggestions = useMemo(() => {
    const q = tagInput.trim().toLowerCase()
    const base = allKnownTags.filter(t => !selectedTagUnion.includes(t))
    return (q ? base.filter(t => t.includes(q)) : base).slice(0, 12)
  }, [allKnownTags, selectedTagUnion, tagInput])

  const applyRating = async (value: number | null) => {
    if (disabled) return
    const applied = await bulkSetHistoryRating(ids, value)
    if (applied === 0) {
      toast.error(`Couldn't rate ${count} ${plural(count)} - not in your library yet`)
    } else {
      const done = value == null ? `Cleared rating on ${applied} ${plural(applied)}` : `Rated ${applied} ${plural(applied)} ${fmtRating(value, ratingSystem)}`
      toast.success(applied < count ? `${done} (${count - applied} not in your library yet)` : done)
    }
    setRateOpen(false)
  }

  const addTag = async (raw: string) => {
    const tag = normalizeTag(raw)
    if (!tag || disabled) return
    await bulkUpdateHistoryTags(ids, [tag], [])
    toast.success(`Added "${tag}" to ${count} ${plural(count)}`)
    setTagInput('')
  }

  const removeTag = async (tag: string) => {
    await bulkUpdateHistoryTags(ids, [], [tag])
    toast.success(`Removed "${tag}"`)
  }

  const setRewatch = async (val: boolean) => {
    if (disabled) return
    await bulkSetHistoryRewatch(ids, val)
    toast.success(val ? `Marked ${count} ${plural(count)} as rewatch` : `Marked ${count} ${plural(count)} as first watch`)
    setRewatchOpen(false)
  }

  const addToList = async (listId: string) => {
    const n = await addItemsToList(listItemIds, listId)
    const name = lists.find(l => l.id === listId)?.name ?? 'list'
    toast.success(n > 0 ? `Added ${n} ${n === 1 ? 'item' : 'items'} to "${name}"` : `Already in "${name}"`)
  }

  const createAndAdd = async (name: string) => {
    if (!name.trim() || disabled) return
    const list = await createListWith(name, listItemIds[0])
    await addItemsToList(listItemIds, list.id)
    toast.success(`Created "${list.name}" with ${listItemIds.length} ${listItemIds.length === 1 ? 'item' : 'items'}`)
    setNewListName('')
    setListsOpen(false)
  }

  const manualLists = lists.filter(l => !l.rules?.enabled)
  const actionBtn = 'h-7 text-xs gap-1'

  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 mb-4 px-3 py-2 rounded-lg bg-card border border-border/60 shadow-sm">
      <button
        onClick={onToggleAll}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
      >
        {allSelected ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4" />}
        {allSelected ? 'Deselect all' : `Select all (${allCount})`}
      </button>

      <div className="h-4 w-px bg-border/60 mx-1" />
      <span className="text-xs font-medium text-foreground">{count} selected</span>

      <div className="flex-1 min-w-0" />

      {/* Rate */}
      <Popover open={rateOpen} onOpenChange={setRateOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" className={actionBtn} disabled={disabled}>
            <Star className="h-3.5 w-3.5" /> Rate
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-3" align="end">
          <p className="text-xs font-medium">Set rating for {count} {plural(count)}</p>
          <p className="text-xs text-muted-foreground mb-2">Every watch of a title or episode has the same rating.</p>
          <RatingInput value={rateValue} onChange={setRateValue} system={ratingSystem} size="md" />
          <div className="flex items-center gap-2 mt-3">
            <Button size="sm" className="h-7 text-xs flex-1" disabled={rateValue == null} onClick={() => applyRating(rateValue)}>
              Apply
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => applyRating(null)}>
              Clear
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {/* Tags */}
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" className={actionBtn} disabled={disabled}>
            <Tag className="h-3.5 w-3.5" /> Tags
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-3" align="end">
          <p className="text-xs font-medium mb-2">Add tag to {count} {plural(count)}</p>
          <Input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(tagInput) } }}
            placeholder="Type a tag, press Enter"
            aria-label="Tag to add"
            className="h-8 text-xs"
          />
          {tagSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {tagSuggestions.map(t => (
                <button
                  key={t}
                  onClick={() => addTag(t)}
                  className="flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-secondary text-muted-foreground hover:bg-primary/10 hover:text-primary text-xs transition-colors cursor-pointer"
                >
                  <Plus className="h-2.5 w-2.5" /> {t}
                </button>
              ))}
            </div>
          )}
          {selectedTagUnion.length > 0 && (
            <>
              <p className="text-[11px] text-muted-foreground mt-3 mb-1">On selection - click to remove</p>
              <div className="flex flex-wrap gap-1">
                {selectedTagUnion.map(t => (
                  <button
                    key={t}
                    onClick={() => removeTag(t)}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/15 text-primary text-xs hover:bg-primary/25 transition-colors cursor-pointer"
                    aria-label={`Remove tag ${t}`}
                  >
                    {t} <X className="h-2.5 w-2.5" />
                  </button>
                ))}
              </div>
            </>
          )}
        </PopoverContent>
      </Popover>

      {/* Lists */}
      <Popover open={listsOpen} onOpenChange={setListsOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" className={actionBtn} disabled={disabled}>
            <ListPlus className="h-3.5 w-3.5" /> Lists
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-2" align="end">
          <p className="text-xs font-medium px-1 mb-1.5">
            Add {listItemIds.length} {listItemIds.length === 1 ? 'item' : 'items'} to list
          </p>
          <div className="space-y-0.5 max-h-56 overflow-y-auto">
            {manualLists.length === 0 && (
              <p className="text-xs text-muted-foreground px-1 py-2">No manual lists yet - create one below.</p>
            )}
            {manualLists.map(l => {
              const allIn = listItemIds.length > 0 && listItemIds.every(id => l.itemIds.includes(id))
              return (
                <button
                  key={l.id}
                  onClick={() => addToList(l.id)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs hover:bg-secondary transition-colors text-left cursor-pointer"
                >
                  <span className="truncate">{l.name}</span>
                  {allIn && <Check className="h-3.5 w-3.5 text-primary flex-shrink-0" />}
                </button>
              )
            })}
          </div>
          <div className="border-t border-border mt-1.5 pt-1.5 flex items-center gap-1">
            <Input
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && newListName.trim()) createAndAdd(newListName) }}
              placeholder="New list..."
              aria-label="New list name"
              className="flex-1 min-w-0 h-7 text-xs"
            />
            <Button size="sm" className="h-7 text-xs" disabled={!newListName.trim()} onClick={() => createAndAdd(newListName)}>
              Add
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {/* Rewatch */}
      <Popover open={rewatchOpen} onOpenChange={setRewatchOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" className={actionBtn} disabled={disabled}>
            <Repeat2 className="h-3.5 w-3.5" /> Rewatch
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-48 p-1" align="end">
          <button
            onClick={() => setRewatch(true)}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs hover:bg-secondary transition-colors text-left cursor-pointer"
          >
            <Repeat2 className="h-3.5 w-3.5 text-info" /> Mark as rewatch
          </button>
          <button
            onClick={() => setRewatch(false)}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs hover:bg-secondary transition-colors text-left cursor-pointer"
          >
            <Square className="h-3.5 w-3.5 text-muted-foreground" /> Mark as first watch
          </button>
        </PopoverContent>
      </Popover>

      <Button size="sm" variant="destructive" className={actionBtn} disabled={disabled} onClick={onDeleteRequest}>
        <Trash2 className="h-3.5 w-3.5" /> Delete
      </Button>
    </div>
  )
}

// The browser skips what is off screen: with 3000 plays drawn, the edit dialog took 0.3 s to open.
// `height` stands in until it was drawn once.
// shortcut: 0.2 s are left with 3000 plays drawn in one group (no grouping), draw only the visible ones if that matters
const offScreen = (height: number): React.CSSProperties =>
  ({ contentVisibility: 'auto', containIntrinsicSize: `0 auto ${height}px`, overflowClipMargin: '4px' })

interface LogItemProps {
  entry: WatchHistoryEntry
  libEntry: LibraryEntry | undefined
  ratingSystem: RatingSystem
  timeFormat: TimeFormat
  selectMode: boolean
  selected: boolean
  skip: boolean   // while off screen
  onSelect: (id: string) => void
  onNavigate: (libEntry: LibraryEntry | undefined) => void
  onEdit: (entry: WatchHistoryEntry) => void
  onDelete: (id: string) => void
}

const LogRow = React.memo(function LogRow({ entry, libEntry, ratingSystem, timeFormat, selectMode, selected, skip, onSelect, onNavigate, onEdit, onDelete }: LogItemProps) {
  const imgSrc = libEntry ? posterUrl(libEntry.posterPath, 'w92') : null
  const title = libEntry?.title ?? entry.mediaId
  const displayRating = effectiveRating(libEntry, entry.episodeKey)

  return (
    <div
      className={cn(
        'flex items-start gap-3 p-3 rounded-lg bg-card border transition-colors',
        'border-border/40 hover:border-border',
        selected && 'border-primary/40 bg-primary/5'
      )}
      onClick={selectMode ? () => onSelect(entry.id) : undefined}
      style={{ ...(skip ? offScreen(60) : {}), ...(selectMode ? { cursor: 'pointer' } : {}) }}
    >
      {selectMode && (
        <div className="flex-shrink-0 flex items-center self-center">
          {selected ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4 text-muted-foreground" />}
        </div>
      )}

      <div
        className={cn('h-14 w-10 rounded overflow-hidden flex-shrink-0 bg-secondary transition-opacity', !selectMode && 'cursor-pointer hover:opacity-80')}
        onClick={selectMode ? undefined : () => onNavigate(libEntry)}
      >
        {imgSrc ? (
          <img src={imgSrc} alt="" className="w-full h-full object-cover" loading="lazy" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">?</div>
        )}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          {/* While selecting, a click on it reaches the row, which selects the entry. */}
          <button
            onClick={selectMode ? undefined : () => onNavigate(libEntry)}
            aria-pressed={selectMode ? selected : undefined}
            className={cn('text-sm font-medium text-foreground truncate cursor-pointer', !selectMode && 'hover:text-primary transition-colors')}
          >
            {title}
          </button>
          {entry.isRewatch && (
            <span className="flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-info/10 text-info border border-info/20 flex-shrink-0">
              <Repeat2 className="h-2.5 w-2.5" /> Rewatch
            </span>
          )}
          {displayRating != null && (
            <span className="flex items-center gap-0.5 text-xs text-warning flex-shrink-0">
              <Star className="h-3 w-3 fill-warning" />
              {fmtRating(displayRating, ratingSystem)}
            </span>
          )}
        </div>
        {entry.episodeTitle && (
          <p className="text-xs text-muted-foreground mt-0.5 truncate">{entry.episodeTitle}</p>
        )}
        {entry.note && (
          <p className="text-xs text-muted-foreground mt-1 italic whitespace-pre-wrap line-clamp-3">"{entry.note}"</p>
        )}
        {entry.tags && entry.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1.5">
            {entry.tags.map((tag) => (
              <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">{tag}</span>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground mt-1">
          {fmtDate(entry.watchedAtDT, 'EEEE, MMM d, yyyy')} at {fmtDate(entry.watchedAtDT, timePattern(timeFormat))}, {fmtRelative(entry.watchedAt)}
        </p>
      </div>

      {!selectMode && (
        <div className="flex items-center gap-1 flex-shrink-0">
          <Button size="icon-sm" variant="ghost" onClick={() => onEdit(entry)} aria-label={`Edit play of ${entry.episodeTitle ?? title}`} className="text-muted-foreground hover:text-foreground">
            <Edit2 className="h-3.5 w-3.5" />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={() => onDelete(entry.id)} aria-label={`Remove play of ${entry.episodeTitle ?? title}`} className="text-muted-foreground hover:text-destructive">
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
})

const LogCard = React.memo(function LogCard({ entry, libEntry, ratingSystem, timeFormat, selectMode, selected, skip, onSelect, onNavigate, onEdit, onDelete }: LogItemProps) {
  const imgSrc = libEntry ? posterUrl(libEntry.posterPath, 'w300') : null
  const title = libEntry?.title ?? entry.mediaId
  const displayRating = effectiveRating(libEntry, entry.episodeKey)
  const hasNote = !!entry.note?.trim()
  const tags = entry.tags ?? []
  // The top-left badge already shows SxEy; strip that prefix from the subtitle so it doesn't repeat
  const epName = entry.episodeTitle?.replace(/^S\d+E\d+:?\s*/, '') ?? ''
  const watchedLine = `${fmtDate(entry.watchedAtDT, 'MMM d, yyyy')} at ${fmtDate(entry.watchedAtDT, timePattern(timeFormat))}`

  const handleClick = () => {
    if (selectMode) { onSelect(entry.id); return }
    onNavigate(libEntry)
  }

  return (
    <div
      className={cn(
        'group relative rounded-lg cursor-pointer focus-within:ring-2 focus-within:ring-ring',
        selected && 'ring-2 ring-primary'
      )}
      onClick={handleClick}
      style={skip ? offScreen(210) : undefined}
    >
      <div className="relative w-full aspect-[2/3] rounded-lg overflow-hidden bg-secondary ring-1 ring-border/40 group-hover:ring-primary/50 transition-all duration-200">
        {imgSrc ? (
          <img
            src={imgSrc}
            alt=""
            className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            loading="lazy"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground p-2 text-center">
            {title}
          </div>
        )}

        {/* Top-left: selection checkbox OR episode/status badge */}
        {selectMode ? (
          <div className="absolute top-1.5 left-1.5 z-10 rounded-md bg-black/55 p-0.5">
            {selected
              ? <CheckSquare className="h-4 w-4 text-primary" />
              : <Square className="h-4 w-4 text-white" />}
          </div>
        ) : entry.episodeKey ? (
          <div className="absolute top-1.5 left-1.5 z-10 inline-flex items-center gap-1 rounded-full bg-black/65 px-1.5 py-0.5">
            <Tv className="h-2.5 w-2.5 text-white/80" />
            <span className="text-[10px] font-mono text-white font-medium">{episodeLabel(entry.episodeKey)}</span>
          </div>
        ) : null}

        {/* Top-right hover actions */}
        {!selectMode && (
          <div className="absolute top-1.5 right-1.5 z-20 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
            <Button
              size="icon-sm"
              variant="ghost"
              className="h-6 w-6 bg-black/50 hover:bg-black/70 text-white rounded-md"
              onClick={() => onEdit(entry)}
              aria-label={`Edit play of ${entry.episodeTitle ?? title}`}
            >
              <Edit2 className="h-3 w-3" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              className="h-6 w-6 bg-black/50 hover:bg-destructive/80 text-white rounded-md"
              onClick={() => onDelete(entry.id)}
              aria-label={`Remove play of ${entry.episodeTitle ?? title}`}
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        )}

        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/80 to-transparent pt-12 pb-2.5 px-2.5">
          {(entry.isRewatch || tags.length > 0 || hasNote) && (
            <div className="flex items-center gap-1 mb-1.5">
              {entry.isRewatch && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] text-white">
                      <Repeat2 className="h-2.5 w-2.5" /> Rewatch
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>Rewatch</TooltipContent>
                </Tooltip>
              )}
              {tags.length > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] text-white">
                      <Tag className="h-2.5 w-2.5" /> {tags.length}
                    </span>
                  </TooltipTrigger>
                  {/* Same chips the list view uses, so a tag looks the same
                      wherever it shows up. */}
                  <TooltipContent className="max-w-56">
                    <div className="flex flex-wrap gap-1">
                      {tags.map((tag) => (
                        <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </TooltipContent>
                </Tooltip>
              )}
              {hasNote && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center justify-center rounded-full bg-black/65 px-1 py-0.5">
                      <MessageSquare className="h-2.5 w-2.5 text-white" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs whitespace-pre-wrap italic">
                    "{entry.note}"
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          )}
          {displayRating != null && (
            <span className="flex items-center gap-0.5 text-[10px] text-warning font-medium">
              <Star className="h-2.5 w-2.5 fill-warning" />
              {fmtRating(displayRating, ratingSystem)}
            </span>
          )}
          {/* A click on it reaches the card, which opens the title or selects the entry. */}
          <button
            aria-pressed={selectMode ? selected : undefined}
            className="block text-[11px] font-semibold text-white text-left leading-tight cursor-pointer"
          >
            <span className="line-clamp-2">{title}</span>
          </button>
          {epName && (
            <p className="text-[10px] text-white/70 truncate leading-tight">{epName}</p>
          )}
          <p className="text-[10px] text-white/70 leading-tight truncate mt-0.5">{watchedLine}</p>
        </div>
      </div>
    </div>
  )
})
