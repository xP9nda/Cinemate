import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Shuffle } from 'lucide-react'
import { inTheWay, matching, pickOne, type Choices } from '../../lib/pick'
import { useStore } from '../../lib/store'
import { fmtRuntime, GENRE_NAMES, mediaLabel, posterUrl } from '../../lib/utils'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger
} from '../ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

const TYPES = [['all', 'All Types'], ['movie', 'Movies'], ['tv', 'TV Shows'], ['anime', 'Anime']]
const TIMES = [['all', 'Any Length'], ['45', 'Up to 45 min'], ['90', 'Up to 90 min'], ['120', 'Up to 2 hours']]
const LABELS: Record<keyof Choices, string> = { type: 'type', genre: 'genre', time: 'length' }

/** The "Pick for me" button, with the dialog that picks something from the watchlist. */
export function PickDialog({ backLabel }: { backLabel: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1 text-xs">
          <Shuffle className="h-3 w-3" /> Pick for me
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <Picker backLabel={backLabel} />
      </DialogContent>
    </Dialog>
  )
}

function Picker({ backLabel }: { backLabel: string }) {
  const navigate = useNavigate()
  const library = useStore(s => s.library)
  const watchlist = useMemo(() => Object.values(library).filter((e) => e.status === 'watchlist'), [library])
  const genres = useMemo(() => [...new Set(watchlist.flatMap((e) => e.genreIds ?? []))]
    .filter((id) => GENRE_NAMES[id])
    .map((id) => [String(id), GENRE_NAMES[id]])
    .sort(([, a], [, b]) => a.localeCompare(b)), [watchlist])
  const [choices, setChoices] = useState<Choices>({ type: 'all', genre: 'all', time: 'all' })
  const [picked, setPicked] = useState(() => pickOne(watchlist))
  const fitting = matching(watchlist, choices)

  const choose = (next: Choices) => {
    setChoices(next)
    setPicked(pickOne(matching(watchlist, next), picked))
  }

  const select = (choice: keyof Choices, options: string[][]) => (
    <Select value={choices[choice]} onValueChange={(value) => choose({ ...choices, [choice]: value })}>
      <SelectTrigger className="h-8 text-xs" aria-label={LABELS[choice]}><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map(([value, name]) => <SelectItem key={value} value={value}>{name}</SelectItem>)}
      </SelectContent>
    </Select>
  )

  return (
    <>
      <DialogHeader>
        <DialogTitle>Pick for Me</DialogTitle>
      </DialogHeader>

      <div className="grid grid-cols-3 gap-2">
        {select('type', TYPES)}
        {select('genre', [['all', 'All Genres'], ...genres])}
        {select('time', TIMES)}
      </div>

      <DialogDescription asChild className="flex h-36 gap-4 text-xs">
        <div aria-live="polite" aria-atomic="true">
          {picked ? (
            <>
              <div key={picked.id} className="w-24 flex-shrink-0 overflow-hidden rounded-lg bg-secondary">
                {picked.posterPath && <img src={posterUrl(picked.posterPath, 'w185')} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 space-y-2">
                <p className="line-clamp-2 text-base font-semibold leading-tight text-foreground">{picked.title}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="text-[10px] px-1.5">{mediaLabel(picked.mediaType)}</Badge>
                  {picked.releaseYear && <span>{picked.releaseYear}</span>}
                  {!!picked.runtime && <span>{fmtRuntime(picked.runtime)}{picked.mediaType !== 'movie' && ' per episode'}</span>}
                </div>
                <p className="line-clamp-2">{picked.genreIds?.map((id) => GENRE_NAMES[id]).filter(Boolean).join(', ')}</p>
                <p>{fitting.length === 1 ? 'The only title that fits.' : `One of ${fitting.length} titles that fit.`}</p>
              </div>
            </>
          ) : (
            <p className="m-auto text-center text-sm">
              Nothing on your watchlist fits.<br />
              {inTheWay(watchlist, choices).length > 0
                ? `Try another ${inTheWay(watchlist, choices).map((c) => LABELS[c]).join(' or ')}.`
                : 'Try loosening more than one choice.'}
            </p>
          )}
        </div>
      </DialogDescription>

      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={() => setPicked(pickOne(fitting, picked))} disabled={fitting.length < 2}>
          <Shuffle className="h-3.5 w-3.5" /> Pick Again
        </Button>
        <Button
          onClick={() => navigate(`/detail/${picked?.mediaType}/${picked?.tmdbId}`, { state: { backLabel } })}
          disabled={!picked}
        >
          Open
        </Button>
      </DialogFooter>
    </>
  )
}
