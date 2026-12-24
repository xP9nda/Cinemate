import { useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clapperboard, Users } from 'lucide-react'
import { isSeen } from '../../lib/mediaStats'
import { PEOPLE_KINDS, readPeople, topPeople, usePeople, type PeopleRecord, type Who } from '../../lib/people'
import { useStore } from '../../lib/store'
import { profileUrl } from '../../lib/utils'
import { ChartCardHeader, MetricBadge, RankBadge, useSavedChoice } from '../../views/Stats'
import { Button } from '../ui/button'
import { Card, CardContent } from '../ui/card'
import { TabButtons } from './TabButtons'
import type { LibraryEntry } from '../../types'

/** The people the user saw most in `titles`, the ones watched in the chosen period. */
export function PeopleStats({ titles }: { titles: LibraryEntry[] }) {
  const { record, reading, error } = usePeople()
  const library = useStore(s => s.library)
  useEffect(() => { void readPeople() }, [])

  if (!record) return null
  const seen = Object.values(library).filter(isSeen)
  const known = seen.filter(e => record.titles[e.id]).length
  return (
    <>
      {known < seen.length && (reading || error) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-0.5 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {reading ? 'Reading the cast of your titles...' : 'The cast of your titles is not complete yet:'} {known} of {seen.length}
          </span>
          {error && (
            <>
              <span>{error}</span>
              <Button size="sm" variant="outline" onClick={() => void readPeople()}>Try Again</Button>
            </>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <PeopleCard record={record} titles={titles} who="cast" />
        <PeopleCard record={record} titles={titles} who="makers" />
      </div>
    </>
  )
}

function PeopleCard({ record, titles, who }: { record: PeopleRecord; titles: LibraryEntry[]; who: Who }) {
  const navigate = useNavigate()
  const [kind, setKind] = useSavedChoice(`stats-people-${who}`, PEOPLE_KINDS, 'all')
  const top = useMemo(() => topPeople(record, titles, who, kind), [record, titles, who, kind])
  const Icon = who === 'cast' ? Users : Clapperboard
  const tone = who === 'cast' ? 'info' : 'success'

  if (top.length === 0 && kind === 'all') return null
  return (
    <Card>
      <ChartCardHeader
        icon={Icon}
        title={who === 'cast' ? 'Most Watched Actors' : kind === 'tv' ? 'Most Watched Creators' : 'Most Watched Directors'}
        subtitle={who === 'makers' && kind === 'all' ? 'For shows, who created them' : undefined}
        tone={tone}
        actions={
          <TabButtons
            small
            value={kind}
            options={[{ value: 'all', label: 'All' }, { value: 'movies', label: 'Movies' }, { value: 'tv', label: 'TV' }]}
            onChange={setKind}
          />
        }
      />
      <CardContent className="p-0">
        {top.length === 0 && (
          <p className="px-4 py-6 text-xs text-muted-foreground text-center">
            Nobody was in more than one {kind === 'tv' ? 'show' : 'movie'} in this period.
          </p>
        )}
        {top.map(({ id, name, photo, count }, i) => (
          <div
            key={id}
            className="flex items-center gap-3 px-4 py-2.5 cursor-pointer group hover:bg-secondary/40 transition-colors border-b border-border/30 last:border-0"
            onClick={() => navigate(`/person/${id}`, { state: { backLabel: 'Stats' } })}
          >
            <RankBadge rank={i} />
            <div className="h-12 w-8 rounded overflow-hidden flex-shrink-0 bg-secondary/50">
              {photo ? (
                <img src={profileUrl(photo)} alt="" className="w-full h-full object-cover group-hover:opacity-80 transition-opacity" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[10px] text-muted-foreground">{name.slice(0, 2)}</div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              {/* The row handles the click; as a button the name can be reached by keyboard. */}
              <button className="block max-w-full text-left text-xs font-medium truncate cursor-pointer group-hover:text-primary transition-colors">
                {name}
              </button>
            </div>
            <MetricBadge tone={tone} icon={Icon}>{count} titles</MetricBadge>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
