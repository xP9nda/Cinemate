import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { ownsPart, toggleEpisode, toggleSeason } from '../../lib/collection'
import { useStore } from '../../lib/store'
import { getMovie, getSeason, getSeries, getTV } from '../../lib/tmdb'
import { releaseYear } from '../../lib/utils'
import type { CollectionFilm, TMDbEpisode, TMDbSearchResult, TMDbSeasonSummary } from '../../types'
import { Checkbox } from '../ui/checkbox'
import { Label } from '../ui/label'

const BOX = 'max-h-52 overflow-y-auto rounded-lg border border-border/50 p-2 space-y-0.5'
const ROW = 'flex items-center gap-2 py-1 text-sm cursor-pointer min-w-0'

/** Tick list of a show's seasons and episodes. Without a value it is the entire show. */
export function ShowParts({ tmdbId, value, onChange }: {
  tmdbId: number
  value: string[] | undefined
  onChange: (parts: string[] | undefined) => void
}) {
  const hideNames = useStore(s => s.settings.spoilerProtection.episodeTitles)
  const [seasons, setSeasons] = useState<TMDbSeasonSummary[] | null>(null)   // null while loading
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [episodes, setEpisodes] = useState<TMDbEpisode[] | null>(null)       // of the open season

  useEffect(() => {
    let current = true
    getTV(tmdbId)
      .then((tv) => { if (current) setSeasons(tv.seasons.filter((s) => s.season_number > 0 && s.episode_count > 0)) })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [tmdbId])

  useEffect(() => {
    if (open === null) return
    let current = true
    setEpisodes(null)
    getSeason(tmdbId, open)
      .then((season) => { if (current) setEpisodes(season.episodes) })
      .catch(() => { if (current) { setOpen(null); setFailed(true) } })
    return () => { current = false }
  }, [tmdbId, open])

  const ticked = value ?? seasons?.map((s) => String(s.season_number)) ?? []
  const keys = episodes?.map((ep) => `${ep.season_number}:${ep.episode_number}`) ?? []

  return (
    <div className="space-y-1.5" role="group" aria-label="What you own">
      <Label>What You Own</Label>
      <div className={BOX}>
        <label className={ROW}>
          <Checkbox checked={!value} onCheckedChange={(v) => onChange(v ? undefined : [])} />
          <span className="font-medium">Entire show</span>
        </label>
        {seasons?.map(({ season_number: n, episode_count }) => {
          const season = String(n)
          const some = ticked.filter((p) => p.startsWith(`${season}:`)).length
          const expanded = open === n
          return (
            <div key={n}>
              <div className="flex items-center gap-2">
                <label className={`${ROW} flex-1`}>
                  <Checkbox
                    checked={ticked.includes(season) || (some > 0 && 'indeterminate')}
                    onCheckedChange={() => onChange(toggleSeason(ticked, season))}
                  />
                  Season {n}
                  <span className="text-xs text-muted-foreground">
                    {some > 0 && `${some} of `}{episode_count} episode{episode_count !== 1 ? 's' : ''}
                  </span>
                </label>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={`Episodes of season ${n}`}
                  onClick={() => setOpen(expanded ? null : n)}
                  className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                >
                  {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
              </div>
              {expanded && (
                <div className="ml-6">
                  {!episodes && <p className="text-xs text-muted-foreground py-1">Loading...</p>}
                  {episodes?.map((ep, i) => (
                    <label key={ep.id} className={ROW}>
                      <Checkbox
                        checked={ownsPart([{ parts: ticked }], keys[i])}
                        onCheckedChange={() => onChange(toggleEpisode(ticked, keys[i], keys))}
                      />
                      <span className="text-xs font-mono text-muted-foreground">E{ep.episode_number}</span>
                      {!hideNames && <span className="truncate">{ep.name}</span>}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {failed
          ? <p className="text-xs text-muted-foreground py-1">The seasons could not be loaded.</p>
          : !seasons && <p className="text-xs text-muted-foreground py-1">Loading...</p>}
      </div>
    </div>
  )
}

/** Tick list of the series a film belongs to, for a box set. Nothing when it has no series. */
export function SeriesFilms({ tmdbId, value, onChange }: {
  tmdbId: number
  value: CollectionFilm[]
  onChange: (films: CollectionFilm[], seriesName: string) => void
}) {
  const [series, setSeries] = useState<{ name: string; films: Array<CollectionFilm & { year: number | null }> } | null>(null)

  useEffect(() => {
    let current = true
    getMovie(tmdbId)
      .then((movie) => movie.belongs_to_collection && getSeries(movie.belongs_to_collection.id))
      .then((found) => {
        if (!current || !found) return
        setSeries({
          name: found.name,
          films: found.parts.map((f: TMDbSearchResult) => ({
            mediaId: `movie:${f.id}`, title: f.title ?? '', posterPath: f.poster_path, year: releaseYear(f.release_date),
          })),
        })
      })
      .catch(() => {})   // the film can be added without its series
    return () => { current = false }
  }, [tmdbId])

  if (!series || series.films.length < 2) return null
  const ticked = new Set(value.map((f) => f.mediaId))
  const toggle = (id: string) => onChange(
    series.films
      .filter((f) => ticked.has(f.mediaId) !== (f.mediaId === id))
      .map(({ mediaId, title, posterPath }) => ({ mediaId, title, posterPath })),
    series.name
  )
  return (
    <div className="space-y-1.5" role="group" aria-label="Films in the box">
      <Label>Films in the Box</Label>
      <div className={BOX}>
        {series.films.map((film) => (
          <label key={film.mediaId} className={ROW}>
            <Checkbox checked={ticked.has(film.mediaId)} onCheckedChange={() => toggle(film.mediaId)} />
            <span className="truncate">{film.title}</span>
            {film.year && <span className="text-xs text-muted-foreground">{film.year}</span>}
          </label>
        ))}
      </div>
    </div>
  )
}
