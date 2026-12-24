import { useState } from 'react'
import { Clock, EyeOff, Languages, MonitorPlay, Star, X, type LucideIcon } from 'lucide-react'
import { LANGUAGES, LENGTHS, NO_FILTERS, SCORES, lengthLabel, type DiscoverFilters } from '../../lib/discover'
import { useStore } from '../../lib/store'
import { getStreamingServices, type StreamingService } from '../../lib/tmdb'
import { cn, countryOf, fmtScore } from '../../lib/utils'
import { Button } from '../ui/button'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '../ui/select'

const languageNames = new Intl.DisplayNames('en', { type: 'language' })
// TMDb's order of services means little further down, so the others are listed by name.
const MOST_USED = 12

interface FilterRowProps {
  filters: DiscoverFilters
  onChange: (patch: Partial<DiscoverFilters>) => void
}

/** What narrows the Discover page down besides its genre and decade buttons, and the way to clear all of it. */
export function DiscoverFilterRow({ filters, onChange }: FilterRowProps) {
  const ratingSystem = useStore(s => s.settings.ratingSystem)
  const country = useStore(s => countryOf(s.settings))
  const { mediaType, hideMine, minScore, length, language } = filters
  const anySet = (Object.keys(NO_FILTERS) as Array<keyof typeof NO_FILTERS>).some((k) => filters[k])

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <Button
        size="sm"
        variant="outline"
        onClick={() => onChange({ hideMine: !hideMine })}
        aria-pressed={hideMine}
        className={cn('h-8 gap-1.5', hideMine ? 'border-primary/40 bg-primary/10 text-primary hover:text-primary' : 'text-muted-foreground')}
      >
        <EyeOff className="h-3 w-3" /> Hide titles I have
      </Button>
      <Choice
        label="Lowest score" any="Any score" icon={Star}
        value={minScore ? String(minScore) : null} onChange={(v) => onChange({ minScore: v ? Number(v) : null })}
      >
        {SCORES.map((n) => <SelectItem key={n} value={String(n)}>{parseFloat(fmtScore(n, ratingSystem))}+</SelectItem>)}
      </Choice>
      <Choice
        label={mediaType === 'tv' || mediaType === 'anime' ? 'Length of an episode' : 'Length'}
        any="Any length" icon={Clock} className="w-36" value={length} onChange={(v) => onChange({ length: v })}
      >
        {LENGTHS.map((l) => <SelectItem key={l} value={l}>{lengthLabel(l, mediaType)}</SelectItem>)}
      </Choice>
      <Choice
        label="Original language" any="Any language" icon={Languages} className="w-36"
        value={language} onChange={(v) => onChange({ language: v })}
      >
        {LANGUAGES.map((l) => <SelectItem key={l} value={l}>{languageNames.of(l.slice(0, 2))}</SelectItem>)}
      </Choice>
      <ServiceChoice key={`${mediaType}:${country}`} country={country} filters={filters} onChange={onChange} />
      {anySet && (
        <Button size="sm" variant="ghost" className="h-8 text-xs px-2 text-muted-foreground" onClick={() => onChange(NO_FILTERS)}>
          <X className="h-3 w-3 mr-1" /> Clear
        </Button>
      )}
    </div>
  )
}

function ServiceChoice({ country, filters: { mediaType, service }, onChange }: FilterRowProps & { country: string }) {
  const [services, setServices] = useState<StreamingService[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Asked for when the list is opened, once more if that failed before.
  const load = (open: boolean): void => {
    if (!open || services) return
    setError(null)
    getStreamingServices(mediaType === 'anime' ? 'tv' : mediaType, country).then(setServices, (e: Error) => setError(e.message))
  }

  // The chosen one is always listed, also when it has nothing of this type or in this country.
  const others = (services ?? []).filter((s) => s.id !== service?.id)
  const item = (s: { id: number; name: string }) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
  return (
    <Choice
      label="Streaming on" any="Any service" icon={MonitorPlay} className="w-44" onOpen={load}
      value={service && String(service.id)} onChange={(v) => onChange({ service: others.find((s) => String(s.id) === v) ?? null })}
    >
      {service && item(service)}
      {others.slice(0, MOST_USED).map(item)}
      {others.length > MOST_USED && <SelectSeparator />}
      {others.slice(MOST_USED).sort((a, b) => a.name.localeCompare(b.name)).map(item)}
      {!services?.length && (
        <SelectItem value="none" disabled>{error ?? (services ? 'None known in your country' : 'Loading...')}</SelectItem>
      )}
    </Choice>
  )
}

function Choice<T extends string>({ label, any, icon: Icon, value, onChange, onOpen, className, children }: {
  label: string
  any: string               // the first item, for no choice
  icon: LucideIcon
  value: T | null
  onChange: (value: T | null) => void
  onOpen?: (open: boolean) => void
  className?: string
  children: React.ReactNode
}) {
  return (
    <Select value={value ?? 'any'} onValueChange={(v) => onChange(v === 'any' ? null : v as T)} onOpenChange={onOpen}>
      <SelectTrigger className={cn('w-32 h-8 text-xs', className)} aria-label={label}>
        <Icon className="h-3 w-3 mr-1 opacity-60" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="any">{any}</SelectItem>
        {children}
      </SelectContent>
    </Select>
  )
}
