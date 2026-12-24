import { ExternalLink } from 'lucide-react'
import { useStore } from '../../lib/store'
import { countryName, countryOf, parseImportDate, posterUrl } from '../../lib/utils'
import { Badge } from '../ui/badge'
import { HoverTooltip } from '../ui/tooltip'
import type { TMDbWatch } from '../../types'

const GROUPS = [['flatrate', 'Stream'], ['free', 'Free'], ['ads', 'With ads'], ['rent', 'Rent'], ['buy', 'Buy']] as const

/** The services that have a title in the user's country, or nothing when it isn't out yet. */
export function WhereToWatch({ watch, releaseDate }: { watch?: TMDbWatch | null; releaseDate?: string }) {
  const country = useStore(s => countryOf(s.settings))
  const groups = GROUPS
    .map(([key, label]) => ({ label, services: watch?.[key] ?? [] }))
    .filter((g) => g.services.length > 0)
  // Services listed before the release are mostly an older namesake's. No date and no service: still in the making.
  if (releaseDate ? parseImportDate(releaseDate) > Date.now() : groups.length === 0) return null

  return (
    <section aria-label="Where to watch" className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
      {groups.map(({ label, services }) => (
        <div key={label} className="flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5">{label}</span>
          {services.map((s) => s.logo_path ? (
            <HoverTooltip key={s.provider_id} label={s.provider_name}>
              <img src={posterUrl(s.logo_path, 'w92')} alt={s.provider_name} className="h-7 w-7 rounded-md ring-1 ring-border" />
            </HoverTooltip>
          ) : (
            <Badge key={s.provider_id} variant="secondary">{s.provider_name}</Badge>
          ))}
        </div>
      ))}
      {groups.length === 0 && <p>Not on any service right now ({countryName(country)}).</p>}
      {watch && (
        <a
          href={watch.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 hover:text-primary transition-colors cursor-pointer"
        >
          <ExternalLink className="h-3 w-3" />
          All options on TMDb
        </a>
      )}
      <span>Data from JustWatch</span>
    </section>
  )
}
