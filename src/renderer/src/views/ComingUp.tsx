import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarClock, Film, Tv } from 'lucide-react'
import { useStore } from '../lib/store'
import { comingUp, groupByDay, useUpcoming, type Coming } from '../lib/upcoming'
import { episodeLabel, posterUrl, readChoice } from '../lib/utils'
import { EmptyState } from '../components/shared/EmptyState'
import { SpoilerText } from '../components/shared/SpoilerText'
import { TabButtons } from '../components/shared/TabButtons'
import { Button } from '../components/ui/button'
import { Progress } from '../components/ui/progress'
import { Skeleton } from '../components/ui/skeleton'

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'show', label: 'Shows' },
  { value: 'movie', label: 'Movies' },
] as const

type Filter = typeof FILTERS[number]['value']

const FILTER_LS_KEY = 'cinemate-upcoming-filter'

export function ComingUp() {
  const library = useStore(s => s.library)
  const apiKey = useStore(s => s.settings.apiKey)
  const { known, checking, error, retry } = useUpcoming()
  const [filter, setFilter] = useState(() => readChoice<Filter>(FILTER_LS_KEY, FILTERS.map((f) => f.value), 'all'))

  const coming = comingUp(library, known ?? {})
  const matching = (f: Filter): Coming[] =>
    coming.filter(({ entry }) => f === 'all' || (entry.mediaType === 'movie') === (f === 'movie'))
  const groups = groupByDay(matching(filter))
  const tryAgain = <Button size="sm" variant="outline" onClick={retry}>Try Again</Button>

  return (
    <div className="flex flex-col h-full">
      <div className="relative p-4 border-b border-border/50">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="font-serif text-xl font-normal mr-2">Coming Up</h1>
          <TabButtons
            options={FILTERS.map((f) => ({ ...f, count: matching(f.value).length }))}
            value={filter}
            onChange={(value) => { setFilter(value); localStorage.setItem(FILTER_LS_KEY, value) }}
          />
          {checking && (
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              Checking {checking.done} of {checking.total} titles
            </span>
          )}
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
                  <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 sticky top-0 bg-background py-1">{heading}</h2>
                  <div className="space-y-2">
                    {items.map((item) => <ComingRow key={item.entry.id} {...item} />)}
                  </div>
                </section>
              ))}
            </>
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

function ComingRow({ entry, next }: Coming) {
  const navigate = useNavigate()
  const blurTitle = useStore(s => s.settings.spoilerProtection.episodeTitles)
  const Icon = entry.mediaType === 'movie' ? Film : Tv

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
    </div>
  )
}
