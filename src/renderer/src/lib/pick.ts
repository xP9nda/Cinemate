import type { LibraryEntry } from '../types'

/** What the user is in the mood for: a media type, a genre id and the most minutes. 'all' lets everything through. */
export type Choices = Record<'type' | 'genre' | 'time', string>

/** The titles that fit every choice. A show's length is that of an episode; an unknown length only fits any time. */
export function matching(entries: LibraryEntry[], { type, genre, time }: Choices): LibraryEntry[] {
  return entries.filter((e) =>
    (type === 'all' || e.mediaType === type)
    && (genre === 'all' || e.genreIds?.includes(Number(genre)))
    && (time === 'all' || (e.runtime && e.runtime <= Number(time))))
}

/** When nothing fits: the choices that would let something through if only they were loosened. */
export function inTheWay(entries: LibraryEntry[], choices: Choices): Array<keyof Choices> {
  return (['type', 'genre', 'time'] as const).filter((c) => matching(entries, { ...choices, [c]: 'all' }).length > 0)
}

/** A random one, but not the last one again unless there is no other. */
export function pickOne(entries: LibraryEntry[], last?: LibraryEntry): LibraryEntry | undefined {
  const others = entries.filter((e) => e.id !== last?.id)
  const from = others.length > 0 ? others : entries
  return from[Math.floor(Math.random() * from.length)]
}
