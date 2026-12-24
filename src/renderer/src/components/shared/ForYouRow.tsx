import { startTransition, useEffect, useState } from 'react'
import { ThumbsUp } from 'lucide-react'
import { sourcesFor, suggestionsFrom, type Suggestion } from '../../lib/forYou'
import { useStore } from '../../lib/store'
import { getRecommendations, requestsDone } from '../../lib/tmdb'
import { dayKey, entryOf } from '../../lib/utils'
import { MediaCard, MediaCardSkeleton } from './MediaCard'
import { ScrollableRow } from './ScrollableRow'

/** Titles the user may like. Stays away when there is nothing to base them on or TMDb gives no answer. */
export function ForYouRow() {
  const library = useStore(s => s.library)
  const [sources] = useState(() => {
    const { apiKey, ratingSystem } = useStore.getState().settings
    return apiKey ? sourcesFor(dayKey(), Object.values(library), ratingSystem) : []
  })
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null)   // null until they are there

  useEffect(() => {
    let left = false
    const load = async () => {
      await requestsDone()   // the rest of the page goes first, as only so many requests fit in a second
      if (left) return
      const answers = await Promise.all(sources.map(async (source) => ({
        source,
        items: await getRecommendations(source.entry.mediaType === 'movie' ? 'movie' : 'tv', source.entry.tmdbId).catch(() => []),
      })))
      startTransition(() => setSuggestions(suggestionsFrom(answers)))   // drawn after what else is waiting
    }
    void load()
    return () => { left = true }
  }, [sources])

  // Checked on every change of the library, so a title leaves the row when it is added.
  const shown = suggestions?.filter(({ item }) => !entryOf(library, item.media_type, item.id)).slice(0, 20)
  if (sources.length === 0 || shown?.length === 0) return null

  return (
    <section className="min-w-0">
      <div className="flex items-center gap-2 mb-3 text-foreground">
        <ThumbsUp className="h-4 w-4 text-primary" />
        <h2 className="font-semibold text-base">For You</h2>
      </div>
      <ScrollableRow>
        {shown
          ? shown.map(({ item, reason }) => (
              <MediaCard key={`${item.media_type}:${item.id}`} item={item} subtitle={reason} backLabel="Home" width={160} />
            ))
          : Array.from({ length: 8 }, (_, i) => <MediaCardSkeleton key={i} width={160} />)}
      </ScrollableRow>
    </section>
  )
}
