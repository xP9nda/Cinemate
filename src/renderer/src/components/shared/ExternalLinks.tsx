import { ExternalLink } from 'lucide-react'
import type { TMDbExternalIds } from '../../types'

const at = (site: string, id: string | null | undefined): string | null =>
  id ? `https://www.${site}/${id}` : null

/** Links to a title's or person's pages elsewhere. `path` is its place on TMDb: "movie/27205". */
export function ExternalLinks({ path, homepage, imdbId, ids }: {
  path: string
  homepage?: string | null
  imdbId?: string | null
  ids?: TMDbExternalIds
}) {
  const links = [
    ['Official Site', homepage],
    ['IMDb', at(path.startsWith('person/') ? 'imdb.com/name' : 'imdb.com/title', imdbId)],
    ['TMDb', at('themoviedb.org', path)],
    ['Wikidata', at('wikidata.org/wiki', ids?.wikidata_id)],
    ['Facebook', at('facebook.com', ids?.facebook_id)],
    ['Instagram', at('instagram.com', ids?.instagram_id)],
    ['X', at('twitter.com', ids?.twitter_id)],
    ['TikTok', at('tiktok.com', ids?.tiktok_id && `@${ids.tiktok_id}`)],
    ['YouTube', at(ids?.youtube_id?.startsWith('UC') ? 'youtube.com/channel' : 'youtube.com', ids?.youtube_id)],
  ]
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-3">
      {links.map(([label, href]) => href && (
        <a
          key={label}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors cursor-pointer"
        >
          <ExternalLink className="h-3 w-3" />
          {label}
        </a>
      ))}
    </div>
  )
}
