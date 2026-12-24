import { useEffect, useState } from 'react'
import { isSeen } from '../../lib/mediaStats'
import { useStore } from '../../lib/store'
import { getSeries } from '../../lib/tmdb'
import { MediaCard, MediaCardSkeleton } from './MediaCard'
import { ScrollableRow } from './ScrollableRow'
import type { TMDbMovie, TMDbSearchResult } from '../../types'

/** A long series starts far to the left of this film: open the row with it in the middle. */
function centerInRow(card: HTMLElement | null): void {
  if (!card) return
  const row = card.parentElement!
  row.scrollLeft = card.offsetLeft - (row.clientWidth - card.offsetWidth) / 2
}

/** The other films of the series a film belongs to, or nothing when there are none. */
export function FilmSeries({ movie, series }: { movie: TMDbMovie; series: NonNullable<TMDbMovie['belongs_to_collection']> }) {
  const [films, setFilms] = useState<TMDbSearchResult[] | null>(null)   // null while loading
  const seen = useStore(s => films?.filter(({ id }) => s.library[`movie:${id}`] && isSeen(s.library[`movie:${id}`])).length)

  useEffect(() => {
    let current = true
    getSeries(series.id)
      .then(({ parts }) => { if (current) setFilms(parts) })
      .catch(() => { if (current) setFilms([]) })
    return () => { current = false }
  }, [series.id])

  if (films && films.length < 2) return null
  return (
    <section className="mt-8">
      <div className="flex items-baseline gap-2 mb-3">
        <h2 className="font-semibold text-sm">{series.name}</h2>
        {films && <span className="text-xs text-muted-foreground whitespace-nowrap">{seen} of {films.length} watched</span>}
      </div>
      <ScrollableRow>
        {!films && Array.from({ length: 6 }, (_, i) => <MediaCardSkeleton key={i} width={144} />)}
        {films?.map((film) => film.id === movie.id ? (
          <div key={film.id} ref={centerInRow} aria-current="true">
            <MediaCard item={film} width={144} subtitle="This film" className="ring-2 ring-primary" />
          </div>
        ) : (
          <MediaCard key={film.id} item={film} backLabel={movie.title} width={144} />
        ))}
      </ScrollableRow>
    </section>
  )
}
