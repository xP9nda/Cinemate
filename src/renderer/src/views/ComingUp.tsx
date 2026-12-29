import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { CalendarClock, CalendarRange, Eye, EyeOff, Film, Filter, Grid, List, Search, Tv } from 'lucide-react'
import { useStore } from '../lib/store'
import { comingUp, groupByDay, inRange, RANGES, useUpcoming, type Coming, type Range } from '../lib/upcoming'
import { cn, episodeLabel, posterUrl, statusLabel } from '../lib/utils'
import { POSTER_BUTTON } from '../components/shared/ContinueWatchingCard'
import { EmptyState } from '../components/shared/EmptyState'
import { MediaCard } from '../components/shared/MediaCard'
import { SpoilerText } from '../components/shared/SpoilerText'
import { TabButtons } from '../components/shared/TabButtons'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Progress } from '../components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Skeleton } from '../components/ui/skeleton'
import { HoverTooltip } from '../components/ui/tooltip'
import { useSavedChoice } from './Stats'
import type { LibraryEntry } from '../types'

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'tv', label: 'TV Shows' },
  { value: 'movie', label: 'Movies' },
  { value: 'anime', label: 'Anime' },
  { value: 'hidden', label: 'Hidden' },
] as const

type Tab = typeof TABS[number]['value']

const RANGE_LABELS: Record<Range, string> = {
  all: 'Any Time', week: 'Next 7 Days', month: 'Next 30 Days', later: 'Later', undated: 'No Date Yet',
}

const STATUSES = ['all', 'watchlist', 'in_progress', 'watched'] as const

/** Hide a title from this page, or show it again. */
export async function setHidden({ id, title }: LibraryEntry, hidden: boolean): Promise<void> {
  const { library, setLibraryEntry } = useStore.getState()
  // Read now: Undo can come after other changes to the title.
  if (!library[id]) return
  await setLibraryEntry({ ...library[id], hiddenFromComingUp: hidden || undefined })
  toast.success(`${title} ${hidden ? 'hidden from' : 'is back in'} Coming Up`, hidden ? {
    action: { label: 'Undo', onClick: () => void setHidden(library[id], false) },
  } : undefined)
}

export function ComingUp() {
  const library = useStore(s => s.library)
  const apiKey = useStore(s => s.settings.apiKey)
  const { known, checking, error, retry } = useUpcoming()
  const [tab, setTab] = useSavedChoice<Tab>('cinemate-upcoming-filter', TABS.map((t) => t.value), 'all')
  const [range, setRange] = useSavedChoice<Range>('cinemate-upcoming-range', RANGES, 'all')
  const [status, setStatus] = useSavedChoice('cinemate-upcoming-status', STATUSES, 'all')
  const [view, setView] = useSavedChoice('cinemate-upcoming-view', ['grid', 'list'], 'list')
  const [search, setSearch] = useState('')

  const { shown, hidden } = comingUp(library, known ?? {})
  const query = search.trim().toLowerCase()
  const inTab = (t: Tab): Coming[] =>
    t === 'hidden' ? hidden : shown.filter(({ entry }) => t === 'all' || entry.mediaType === t)
  const matching = (t: Tab): Coming[] => inTab(t).filter(({ entry, next }) =>
    entry.title.toLowerCase().includes(query) && inRange(next.day, range) && (status === 'all' || entry.status === status))
  const groups = groupByDay(matching(tab))
  const filteredOut = groups.length === 0 && inTab(tab).length > 0
  const tryAgain = <Button size="sm" variant="outline" onClick={retry}>Try Again</Button>

  return (
    <div className="flex flex-col h-full">
      <div className="relative p-4 border-b border-border/50">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="font-serif text-xl font-normal mr-2">Coming Up</h1>
          <TabButtons
            options={TABS.map((t) => ({ ...t, count: matching(t.value).length }))}
            value={tab}
            onChange={setTab}
          />
          {checking && (
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              Checking {checking.done} of {checking.total} titles
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap mt-3">
          <div className="relative flex-1 min-w-32">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Filter..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-8 w-full text-sm"
              aria-label="Filter by title"
            />
          </div>
          <Select value={range} onValueChange={(v) => setRange(v as Range)}>
            <SelectTrigger className="h-8 w-36 text-xs" aria-label="Time range">
              <CalendarRange className="h-3 w-3 mr-1 opacity-60" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGES.map((r) => <SelectItem key={r} value={r}>{RANGE_LABELS[r]}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
            <SelectTrigger className="h-8 w-36 text-xs" aria-label="Library status">
              <Filter className="h-3 w-3 mr-1 opacity-60" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUSES.map((s) => <SelectItem key={s} value={s}>{s === 'all' ? 'Any Status' : statusLabel(s)}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1">
            <Button size="icon-sm" variant={view === 'grid' ? 'default' : 'ghost'} onClick={() => setView('grid')} aria-label="Grid view" aria-pressed={view === 'grid'}>
              <Grid className="h-3.5 w-3.5" />
            </Button>
            <Button size="icon-sm" variant={view === 'list' ? 'default' : 'ghost'} onClick={() => setView('list')} aria-label="List view" aria-pressed={view === 'list'}>
              <List className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        {checking && (
          <Progress
            value={(checking.done / checking.total) * 100}
            aria-label="Checking your titles"
            className="absolute inset-x-0 bottom-0 h-0.5 rounded-none"
          />
        )}
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="p-4 space-y-6">
          {!apiKey ? (
            <EmptyState icon={CalendarClock} title="No API key" description="Configure your TMDb API key in Settings to use Coming Up." />
          ) : groups.length > 0 ? (
            <>
              {error && (
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  Not everything could be checked. {error}
                  {tryAgain}
                </div>
              )}
              {groups.map(([heading, items]) => (
                <section key={heading}>
                  <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 sticky top-0 z-30 bg-background py-1">{heading}</h2>
                  {view === 'grid' ? (
                    <div className="grid grid-cols-[repeat(auto-fill,160px)] gap-3">
                      {items.map((item) => <ComingCard key={item.entry.id} {...item} />)}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {items.map((item) => <ComingRow key={item.entry.id} {...item} />)}
                    </div>
                  )}
                </section>
              ))}
            </>
          ) : filteredOut ? (
            <EmptyState
              icon={CalendarClock}
              title="No matches"
              description="Nothing here fits the search and filters."
              action={<Button size="sm" variant="outline" onClick={() => { setSearch(''); setRange('all'); setStatus('all') }}>Clear Filters</Button>}
            />
          ) : tab === 'hidden' ? (
            <EmptyState icon={EyeOff} title="Nothing hidden" description="Titles you hide from Coming Up are listed here, so you can show them again." />
          ) : checking ? (
            Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="space-y-3">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-20 rounded-lg" />
              </div>
            ))
          ) : error ? (
            <EmptyState icon={CalendarClock} title="Something went wrong" description={error} action={tryAgain} />
          ) : known && (
            <EmptyState
              icon={CalendarClock}
              title="Nothing coming up"
              description="New episodes of your shows and movies on your watchlist appear here as soon as they are announced."
            />
          )}
        </div>
      </div>
    </div>
  )
}

export function hideButton({ hiddenFromComingUp: hidden = false }: LibraryEntry) {
  return { hidden, Icon: hidden ? Eye : EyeOff, label: hidden ? 'Show in Coming Up' : 'Hide from Coming Up' }
}

function ComingCard({ entry, next }: Coming) {
  const blurTitle = useStore(s => s.settings.spoilerProtection.episodeTitles)
  const { hidden, Icon, label } = hideButton(entry)
  const release = next.episode ? episodeLabel(next.episode) : next.release

  return (
    <div className="group relative">
      <MediaCard
        entry={entry}
        backLabel="Coming Up"
        subtitle={[release, !blurTitle && next.name, next.network].filter(Boolean).join(' / ')}
      />
      <HoverTooltip label={label}>
        <button
          className={cn(POSTER_BUTTON, 'right-2')}
          onClick={() => void setHidden(entry, !hidden)}
          aria-label={`${label}: ${entry.title}`}
        >
          <Icon className="h-3.5 w-3.5 text-white/70" />
        </button>
      </HoverTooltip>
    </div>
  )
}

function ComingRow({ entry, next }: Coming) {
  const navigate = useNavigate()
  const blurTitle = useStore(s => s.settings.spoilerProtection.episodeTitles)
  const Icon = entry.mediaType === 'movie' ? Film : Tv
  const { hidden, Icon: HideIcon, label: hideLabel } = hideButton(entry)

  return (
    <div
      className="flex items-start gap-3 p-2.5 rounded-lg bg-card border border-border/40 hover:border-border transition-colors cursor-pointer"
      onClick={() => navigate(`/detail/${entry.mediaType}/${entry.tmdbId}`, { state: { backLabel: 'Coming Up' } })}
    >
      <div className="h-14 w-10 rounded overflow-hidden flex-shrink-0 bg-secondary flex items-center justify-center">
        {entry.posterPath
          ? <img src={posterUrl(entry.posterPath, 'w92')} alt="" className="w-full h-full object-cover" loading="lazy" />
          : <Icon className="h-4 w-4 text-muted-foreground/40" />}
      </div>
      <div className="flex-1 min-w-0">
        {/* A click on it reaches the row, which opens the title. */}
        <button className="block max-w-full truncate text-sm font-medium text-left cursor-pointer">{entry.title}</button>
        <p className="text-xs text-muted-foreground truncate">
          {next.episode ? episodeLabel(next.episode) : next.release}
          {next.name && <SpoilerText blur={blurTitle} className="ml-2">{next.name}</SpoilerText>}
        </p>
        {next.network && <p className="text-xs text-muted-foreground truncate">{next.network}</p>}
      </div>
      <HoverTooltip label={hideLabel}>
        <Button
          size="icon-sm"
          variant="ghost"
          className="self-center"
          onClick={(e) => { e.stopPropagation(); void setHidden(entry, !hidden) }}
          aria-label={`${hideLabel}: ${entry.title}`}
        >
          <HideIcon className="h-3.5 w-3.5" />
        </Button>
      </HoverTooltip>
    </div>
  )
}
