import type { CollectionEntry } from '../types'

export const COLLECTION_SORTS = ['addedDate', 'purchasedDate', 'title'] as const
export type CollectionSort = typeof COLLECTION_SORTS[number]

/** Items without a purchase date come last in both directions. Equal ones are listed newest first. */
export function sortCollection<T extends Pick<CollectionEntry, CollectionSort>>(items: T[], sort: CollectionSort, dir: 'asc' | 'desc'): T[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...items].sort((a, b) => {
    if (sort === 'addedDate') return sign * (a.addedDate - b.addedDate)
    if (sort === 'purchasedDate' && !a.purchasedDate !== !b.purchasedDate) return a.purchasedDate ? -1 : 1
    return sign * (a[sort] ?? '').localeCompare(b[sort] ?? '') || b.addedDate - a.addedDate
  })
}

/** Every title in a collection entry: a box set of films has several. */
export function mediaIdsOf({ films, mediaId }: Pick<CollectionEntry, 'films' | 'mediaId'>): string[] {
  return films?.map((f) => f.mediaId) ?? (mediaId ? [mediaId] : [])
}

/** Whether these copies of a show include a season ("1") or an episode ("1:3"). */
export function ownsPart(copies: Pick<CollectionEntry, 'parts'>[], part: string): boolean {
  const season = part.split(':')[0]
  return copies.some(({ parts }) => !parts || parts.includes(part) || parts.includes(season))
}

const withoutSeason = (parts: string[], season: string): string[] =>
  parts.filter((p) => p.split(':')[0] !== season)

export function toggleSeason(parts: string[], season: string): string[] {
  const others = withoutSeason(parts, season)
  return parts.includes(season) ? others : [...others, season]
}

/** `episodes` are the keys of the whole season: with all of them ticked it is kept as the season. */
export function toggleEpisode(parts: string[], episode: string, episodes: string[]): string[] {
  const season = episode.split(':')[0]
  const ticked = episodes.filter((e) => ownsPart([{ parts }], e) !== (e === episode))
  return [...withoutSeason(parts, season), ...(ticked.length === episodes.length ? [season] : ticked)]
}

/** [1, 2, 3, 5] as "1-3, 5" */
function ranges(numbers: number[]): string {
  const runs: number[][] = []
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const run = runs[runs.length - 1]
    if (run && n === run[run.length - 1] + 1) run.push(n)
    else runs.push([n])
  }
  return runs.map((r) => r.length > 1 ? `${r[0]}-${r[r.length - 1]}` : r[0]).join(', ')
}

/** What is in the box, or nothing for a single film or an entire show. */
export function contentsLabel({ films, parts }: Pick<CollectionEntry, 'films' | 'parts'>): string {
  if (films) return `${films.length} films`
  if (!parts) return ''
  const seasons: number[] = []
  const episodes = new Map<number, number[]>()
  for (const part of parts) {
    const [season, episode] = part.split(':').map(Number)
    if (episode === undefined) seasons.push(season)
    else episodes.set(season, [...(episodes.get(season) ?? []), episode])
  }
  return [
    ...(seasons.length ? [`Season${seasons.length > 1 ? 's' : ''} ${ranges(seasons)}`] : []),
    ...[...episodes].sort(([a], [b]) => a - b).map(([season, eps]) => `S${season}E${ranges(eps)}`),
  ].join(' / ')
}
