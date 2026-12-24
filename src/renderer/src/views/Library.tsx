import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Grid, List, ArrowUp, ArrowDown, Search, Trash2, Edit2, MoreHorizontal, BookOpen, Star, Filter, ArrowUpDown, RotateCcw, Undo2
} from 'lucide-react'
import { useStore } from '../lib/store'
import {
  aggregateEntryStats, entryTimeRemaining, entryEpisodesRemaining, entryLastWatchedAt, isRewatching, watchedEpisodeCount
} from '../lib/mediaStats'
import { playsOf } from '../lib/plays'
import { cn, posterUrl, fmtDate, fmtRating, statusLabel, statusColor, mediaLabel, readChoice, resolvePageSize, DEFAULT_PAGINATION } from '../lib/utils'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Badge } from '../components/ui/badge'
import { EmptyState } from '../components/shared/EmptyState'
import { MediaEditSheet } from '../components/shared/MediaEditSheet'
import { MediaCard } from '../components/shared/MediaCard'
import { PosterGrid } from '../components/shared/PosterGrid'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { ContinueWatchingCard } from '../components/shared/ContinueWatchingCard'
import { ScrollableRow } from '../components/shared/ScrollableRow'
import { MediaStatsBar } from '../components/shared/MediaStatsBar'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger
} from '../components/ui/dropdown-menu'
import { toast } from 'sonner'
import type { LibraryEntry, RatingSystem, WatchStatus } from '../types'

// 'rewatching' is a derived view (entries with an active rewatch boundary), not a
// stored WatchStatus, so it lives alongside the real statuses as a virtual tab.
type LibTab = WatchStatus | 'all' | 'rewatching'

const STATUS_TABS: { value: LibTab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'watched', label: 'Watched' },
  { value: 'watchlist', label: 'Watchlist' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'rewatching', label: 'Rewatching' },
  { value: 'dropped', label: 'Dropped' }
]

const TAB_VALUES = STATUS_TABS.map((t) => t.value)

type SortKey = 'title' | 'rating' | 'year' | 'addedDate' | 'watchedDate' | 'timeRemaining' | 'episodesRemaining'
type MediaFilter = 'all' | 'movie' | 'tv' | 'anime'
type ViewMode = 'grid' | 'list'
type SortDir = 'asc' | 'desc'

const LS = {
  tab: 'cinemate-library-tab',
  search: 'cinemate-library-search',
  media: 'cinemate-library-media',
  sort: 'cinemate-library-sort',
  sortDir: 'cinemate-library-sort-dir',
  view: 'cinemate-library-view'
} as const

const SORT_KEYS: SortKey[] = ['title', 'rating', 'year', 'addedDate', 'watchedDate', 'timeRemaining', 'episodesRemaining']

const TAB_DEFAULT_SORT: Record<LibTab, SortKey> = {
  all: 'addedDate',
  watched: 'watchedDate',
  in_progress: 'watchedDate',
  watchlist: 'addedDate',
  dropped: 'addedDate',
  rewatching: 'watchedDate',
}

function sortLSKey(tab: LibTab) { return `${LS.sort}-${tab}` }
function readTabSort(tab: LibTab) {
  return readChoice(sortLSKey(tab), SORT_KEYS, TAB_DEFAULT_SORT[tab])
}

export function Library() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const library = useStore(s => s.library)
  const settings = useStore(s => s.settings)
  const removeLibraryEntry = useStore(s => s.removeLibraryEntry)
  const undoRewatch = useStore(s => s.undoRewatch)
  const undropMedia = useStore(s => s.undropMedia)
  const reconcileAiredSinceWatched = useStore(s => s.reconcileAiredSinceWatched)
  const [tab, setTab] = useState<LibTab>(() => {
    const linked = searchParams.get('tab') as LibTab
    return TAB_VALUES.includes(linked) ? linked : readChoice(LS.tab, TAB_VALUES, 'all')
  })
  const [search, setSearch] = useState(() => localStorage.getItem(LS.search) ?? '')
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>(
    () => readChoice(LS.media, ['all', 'movie', 'tv', 'anime'], 'all')
  )
  const [sort, setSort] = useState<SortKey>(() => readTabSort(tab))
  const [sortDir, setSortDir] = useState<SortDir>(
    () => readChoice(LS.sortDir, ['asc', 'desc'], 'desc')
  )
  const [view, setView] = useState<ViewMode>(
    () => readChoice(LS.view, ['grid', 'list'], 'grid')
  )
  const [editEntry, setEditEntry] = useState<LibraryEntry | null>(null)
  const [removing, setRemoving] = useState<LibraryEntry | null>(null)
  const removingPlays = useStore(s => removing ? playsOf(s.watchHistory, removing.id).length : 0)
  const [page, setPage] = useState(1)
  const PAGE_SIZE = resolvePageSize(settings.pagination?.library, DEFAULT_PAGINATION.library)

  const scrollRef = useRef<HTMLDivElement>(null)
  const CARD_WIDTH = 160

  useEffect(() => { localStorage.setItem(LS.tab, tab) }, [tab])
  // The Watched and In Progress tabs are where a revived show appears (or vanishes
  // from), so re-check for newly-aired episodes when either is opened (debounced in store).
  useEffect(() => {
    if (tab === 'watched' || tab === 'in_progress') reconcileAiredSinceWatched()
  }, [tab, reconcileAiredSinceWatched])
  useEffect(() => { localStorage.setItem(LS.search, search) }, [search])
  useEffect(() => { localStorage.setItem(LS.media, mediaFilter) }, [mediaFilter])
  useEffect(() => { localStorage.setItem(sortLSKey(tab), sort) }, [sort, tab])
  useEffect(() => { localStorage.setItem(LS.sortDir, sortDir) }, [sortDir])
  useEffect(() => { localStorage.setItem(LS.view, view) }, [view])

  // Tab + media-type scope, before the text filter is applied. The stats row
  // summarises this set, so typing in the filter box doesn't churn the runtime
  // fetch the way per-keystroke recomputation would.
  const scopedEntries = useMemo(() => {
    let entries = Object.values(library)
    if (tab === 'rewatching') entries = entries.filter(isRewatching)
    else if (tab !== 'all') entries = entries.filter((e) => e.status === tab)
    // In Progress mirrors Home's Continue Watching: TV/anime only (movies don't have episodic progress)
    if (tab === 'in_progress') entries = entries.filter((e) => e.mediaType !== 'movie')
    if (mediaFilter !== 'all') entries = entries.filter((e) => e.mediaType === mediaFilter)
    return entries
  }, [library, tab, mediaFilter])

  // Read the denormalised per-entry runtime totals - cheap synchronous sum, no
  // TMDb fetch on view. Totals are maintained on the write path (store.setLibraryEntry).
  const stats = useMemo(() => aggregateEntryStats(scopedEntries), [scopedEntries])

  const filtered = useMemo(() => {
    let entries = scopedEntries
    if (search.trim()) {
      const q = search.toLowerCase()
      entries = entries.filter((e) => e.title.toLowerCase().includes(q))
    }
    // Precompute each entry's sort key once: some keys scan the entry (last-watched
    // walks tvProgress), so computing them inside the comparator would rescan on
    // every compare. In Progress sorts by the last episode watched, so it reorders
    // as episodes are logged; every other tab sorts by the entry's own watchedDate -
    // the date its card shows - so the order matches the displayed "Watched" date.
    const sortKey = (e: LibraryEntry): number | string => {
      switch (sort) {
        case 'title': return e.title.toLowerCase()
        case 'rating': return e.userRating ?? -1
        case 'year': return e.releaseYear ?? 0
        case 'addedDate': return e.addedDate
        case 'watchedDate':
          return tab === 'in_progress'
            ? entryLastWatchedAt(e)
            : (e.watchedDate ? new Date(e.watchedDate).getTime() : 0)
        case 'timeRemaining': return entryTimeRemaining(e)
        case 'episodesRemaining': return entryEpisodesRemaining(e)
      }
      return 0
    }
    const keys = new Map(entries.map((e): [string, number | string] => [e.id, sortKey(e)]))
    // Copy before sorting: when there's no search term `entries` is the memoised
    // scopedEntries array, and an in-place sort would mutate it.
    return [...entries].sort((a, b) => {
      const av = keys.get(a.id)!
      const bv = keys.get(b.id)!
      if (typeof av === 'string') {
        return sortDir === 'asc' ? av.localeCompare(bv as string) : (bv as string).localeCompare(av)
      }
      return sortDir === 'asc' ? av - (bv as number) : (bv as number) - av
    })
  }, [scopedEntries, search, sort, sortDir, tab])

  const paged = filtered.slice(0, page * PAGE_SIZE)
  const hasMore = paged.length < filtered.length

  // Another view of the library starts from the top.
  useEffect(() => {
    setPage(1)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [tab, search, mediaFilter, sort, sortDir, view])

  // Stable callbacks so MediaCard's memo isn't broken every render
  const askDelete = useCallback((entry: LibraryEntry) => setRemoving(entry), [])
  const handleDelete = async (entry: LibraryEntry) => {
    setRemoving(null)
    await removeLibraryEntry(entry.id)
    toast.success(`Removed ${entry.title}`)
  }
  const handleEdit = useCallback((entry: LibraryEntry) => setEditEntry(entry), [])
  const handleUndoRewatch = useCallback(async (entry: LibraryEntry) => {
    await undoRewatch(entry)
    toast.success(`Stopped rewatching ${entry.title}`)
  }, [undoRewatch])
  const handleUndrop = useCallback(async (entry: LibraryEntry) => {
    await undropMedia(entry)
    toast.success(`${entry.title} restored`)
  }, [undropMedia])

  const counts = useMemo(() => {
    const result = { all: 0, watched: 0, watchlist: 0, in_progress: 0, dropped: 0, rewatching: 0 }
    for (const e of Object.values(library)) {
      result.all++
      if (e.status !== 'in_progress' || e.mediaType !== 'movie') result[e.status]++   // as the tab lists them
      if (isRewatching(e)) result.rewatching++
    }
    return result
  }, [library])

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-border/50 space-y-3">
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <h1 className="font-serif text-xl font-normal mr-2">Library</h1>
          <div className="relative flex-1 min-w-32">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Filter..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-8 w-full text-sm"
              aria-label="Filter library"
            />
          </div>
          <Select value={mediaFilter} onValueChange={(v) => setMediaFilter(v as typeof mediaFilter)}>
            <SelectTrigger className="h-8 w-32 text-xs" aria-label="Media type">
              <Filter className="h-3 w-3 mr-1 opacity-60" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              <SelectItem value="movie">Movies</SelectItem>
              <SelectItem value="tv">TV Shows</SelectItem>
              <SelectItem value="anime">Anime</SelectItem>
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
            <SelectTrigger className="h-8 w-40 text-xs" aria-label="Sort by">
              <ArrowUpDown className="h-3 w-3 mr-1 opacity-60" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="addedDate">Date Added</SelectItem>
              <SelectItem value="watchedDate">Date Watched</SelectItem>
              <SelectItem value="title">Title</SelectItem>
              <SelectItem value="rating">Rating</SelectItem>
              <SelectItem value="year">Year</SelectItem>
              <SelectItem value="timeRemaining">Time Remaining</SelectItem>
              <SelectItem value="episodesRemaining">Episodes Remaining</SelectItem>
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="secondary"
                  onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  aria-label="Toggle sort direction"
                >
                  {sortDir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{sortDir === 'asc' ? 'Ascending' : 'Descending'}</TooltipContent>
            </Tooltip>
            {tab !== 'in_progress' && (
              <>
                <Button size="icon-sm" variant={view === 'grid' ? 'default' : 'ghost'} onClick={() => setView('grid')} aria-label="Grid view" aria-pressed={view === 'grid'}>
                  <Grid className="h-3.5 w-3.5" />
                </Button>
                <Button size="icon-sm" variant={view === 'list' ? 'default' : 'ghost'} onClick={() => setView('list')} aria-label="List view" aria-pressed={view === 'list'}>
                  <List className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          </div>
        </div>

        <ScrollableRow>
          {STATUS_TABS.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => { setTab(value); setSort(readTabSort(value)) }}
              aria-pressed={tab === value}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm whitespace-nowrap transition-colors cursor-pointer flex-shrink-0',
                tab === value
                  ? 'bg-primary/15 text-primary font-medium'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
              )}
            >
              {label}
              <span className="text-xs opacity-60">{counts[value]}</span>
            </button>
          ))}
        </ScrollableRow>

        {scopedEntries.length > 0 && (
          <MediaStatsBar stats={stats} emphasizeRemaining={tab === 'in_progress'} />
        )}
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="p-4 w-full min-w-0 box-border">
          {filtered.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={search ? 'No results'
                : tab === 'rewatching' ? 'Nothing being rewatched'
                : `Nothing ${tab === 'all' ? 'in your library' : `in ${tab.replace(/_/g, ' ')}`}`}
              description={search ? 'Try a different search term.'
                : tab === 'rewatching' ? "Start a rewatch from a show's page to see it here."
                : 'Start tracking by searching for movies and TV shows.'}
            />
          ) : (view === 'grid' || tab === 'in_progress') ? (
            <PosterGrid items={paged} cardWidth={CARD_WIDTH}>
              {(entry) => tab === 'in_progress' ? (
                <ContinueWatchingCard
                  key={entry.id}
                  entry={entry}
                  onNavigate={(path, extraState) => navigate(path, { state: { backLabel: 'Library', ...extraState } })}
                  width={CARD_WIDTH}
                />
              ) : (
                <MediaCard
                  key={entry.id}
                  entry={entry}
                  backLabel="Library"
                  onEdit={handleEdit}
                  onDelete={askDelete}
                  onUndoRewatch={tab === 'rewatching' ? handleUndoRewatch : undefined}
                  onUndrop={tab === 'dropped' ? handleUndrop : undefined}
                  showDates
                />
              )}
            </PosterGrid>
          ) : (
            <div className="space-y-1.5 w-full min-w-0">
              {paged.map((entry) => (
                <ListRow
                  key={entry.id}
                  entry={entry}
                  ratingSystem={settings.ratingSystem}
                  onNavigate={() => navigate(`/detail/${entry.mediaType}/${entry.tmdbId}`, { state: { backLabel: 'Library' } })}
                  onEdit={() => setEditEntry(entry)}
                  onDelete={() => setRemoving(entry)}
                  onUndoRewatch={tab === 'rewatching' ? () => handleUndoRewatch(entry) : undefined}
                  onUndrop={tab === 'dropped' ? () => handleUndrop(entry) : undefined}
                />
              ))}
            </div>
          )}
          {hasMore && (
            <div className="flex justify-center pt-6">
              <Button variant="outline" onClick={() => setPage((p) => p + 1)}>
                Load More ({filtered.length - paged.length} remaining)
              </Button>
            </div>
          )}
        </div>
      </div>

      {removing && (
        <ConfirmDialog
          open
          title={`Remove ${removing.title}?`}
          action="Remove"
          destructive
          onConfirm={() => { void handleDelete(removing) }}
          onClose={() => setRemoving(null)}
        >
          It is removed from your library together with its ratings, its notes and {removingPlays === 1 ? '1 logged play' : `${removingPlays} logged plays`}. This cannot be undone.
        </ConfirmDialog>
      )}

      {editEntry && (
        <MediaEditSheet open onClose={() => setEditEntry(null)} entry={editEntry} />
      )}
    </div>
  )
}

interface ListRowProps {
  entry: LibraryEntry
  ratingSystem: RatingSystem
  onNavigate: () => void
  onEdit: () => void
  onDelete: () => void
  onUndoRewatch?: () => void
  onUndrop?: () => void
}

function ListRow({ entry, ratingSystem, onNavigate, onEdit, onDelete, onUndoRewatch, onUndrop }: ListRowProps) {
  const imgSrc = posterUrl(entry.posterPath, 'w92')

  return (
    <div
      className="flex items-center gap-3 p-3 rounded-lg bg-card border border-border/40 hover:border-border transition-colors cursor-pointer"
      onClick={onNavigate}
    >
      <div className="h-16 w-11 rounded overflow-hidden flex-shrink-0 bg-secondary">
        {imgSrc ? (
          <img src={imgSrc} alt="" className="w-full h-full object-cover" loading="lazy" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">?</div>
        )}
      </div>

      <div className="flex-1 min-w-0">
        {/* A click on it reaches the row, which opens the title. */}
        <button className="block max-w-full truncate text-sm font-medium text-left cursor-pointer">{entry.title}</button>
        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
          <Badge variant="outline" className="text-[10px] px-1.5">{mediaLabel(entry.mediaType)}</Badge>
          {entry.releaseYear && <span className="text-xs text-muted-foreground">{entry.releaseYear}</span>}
          {entry.tvProgress && <span className="text-xs text-muted-foreground">{watchedEpisodeCount(entry)} ep watched</span>}
        </div>
        <div className="flex items-center gap-3 mt-1 flex-wrap">
          <span className="text-[11px] text-muted-foreground">Added {fmtDate(entry.addedDate, 'MMM d, yyyy')}</span>
          {entry.watchedDate && (
            <span className="text-[11px] text-muted-foreground">Watched {fmtDate(entry.watchedDate, 'MMM d, yyyy')}</span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3 flex-shrink-0">
        <span className={cn('text-xs font-medium', statusColor(entry.status))}>{statusLabel(entry.status)}</span>
        {entry.userRating != null && (
          <span className="flex items-center gap-0.5 text-xs text-warning font-medium">
            <Star className="h-3 w-3 fill-warning" />
            {fmtRating(entry.userRating, ratingSystem)}
          </span>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
            <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${entry.title}`}>
              <MoreHorizontal className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onEdit() }}>
              <Edit2 className="h-3.5 w-3.5 mr-2" /> Edit
            </DropdownMenuItem>
            {onUndoRewatch && (
              <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onUndoRewatch() }}>
                <RotateCcw className="h-3.5 w-3.5 mr-2" /> Undo rewatch
              </DropdownMenuItem>
            )}
            {onUndrop && (
              <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onUndrop() }}>
                <Undo2 className="h-3.5 w-3.5 mr-2" /> Undo drop
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={(e) => { e.stopPropagation(); onDelete() }}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5 mr-2" /> Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
