import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useSeenIn } from '../../lib/people'
import { profileUrl } from '../../lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { ScrollableRow } from './ScrollableRow'
import { SpoilerText } from './SpoilerText'
import type { LibraryEntry } from '../../types'

export interface CastMember {
  id: number
  name: string
  character: string
  profile_path: string | null
  episodeCount?: number
}

const CARD_WIDTH = 80   // matches w-20
const GAP = 12          // matches gap-3
const PAD_TOP = 8       // py-2 on the scroll container
// Vertical centre of the avatar circle, used to anchor the scroll arrows.
const ARROW_TOP = PAD_TOP + CARD_WIDTH / 2

// Above this many people, render a horizontal window instead of mounting every
// card. Each card is a Radix Tooltip, and a long-running show's guest-star list
// can reach several thousand entries - otherwise that many live tooltip
// contexts. Smaller casts keep the plain flow layout (cheap, and avoids the
// fixed-height track a windowed list needs).
const VIRTUALIZE_THRESHOLD = 60

interface CastRowProps {
  members: CastMember[]
  titleId: string   // library id of the title they are the cast of
  title: string     // and its name, for the way back
  blurEpisodeCounts: boolean
  onSelect: (id: number) => void
}

function CastCard({ member, title, seenIn, blurEpisodeCounts, onSelect }: {
  member: CastMember
  title: string
  seenIn?: LibraryEntry[]
  blurEpisodeCounts: boolean
  onSelect: (id: number) => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className="flex-shrink-0 self-start w-20 text-center cursor-pointer group"
          onClick={() => onSelect(member.id)}
        >
          <div className="h-20 w-20 rounded-full overflow-hidden bg-secondary mx-auto mb-1.5 outline outline-2 outline-transparent group-hover:outline-primary transition-all">
            {member.profile_path ? (
              <img src={profileUrl(member.profile_path)} alt={member.name} className="w-full h-full object-cover" loading="lazy" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">
                {member.name.slice(0, 2)}
              </div>
            )}
          </div>
          <p className="text-xs font-medium line-clamp-1 group-hover:text-primary transition-colors">{member.name}</p>
          <p className="text-xs text-muted-foreground line-clamp-1 leading-tight">{member.character}</p>
          {member.episodeCount != null && (
            <SpoilerText blur={blurEpisodeCounts} className="text-[11px] text-muted-foreground leading-tight block mt-0.5">
              {member.episodeCount} ep{member.episodeCount !== 1 ? 's' : ''}
            </SpoilerText>
          )}
          {seenIn && (
            <p className="text-[11px] text-muted-foreground leading-tight mt-0.5 -mx-1.5 whitespace-nowrap">
              Seen in {seenIn.length} {seenIn.length === 1 ? 'other' : 'others'}
            </p>
          )}
        </button>
      </TooltipTrigger>
      {/* Radix repeats the content for screen readers unless there is a label, links and all. */}
      <TooltipContent
        side="bottom"
        aria-label={[member.name, member.character, seenIn && `Also seen in ${seenIn.map((e) => e.title).join(', ')}`].filter(Boolean).join('. ')}
      >
        <p className="font-medium">{member.name}</p>
        {member.character && <p className="text-xs opacity-75">{member.character}</p>}
        {member.episodeCount != null && !blurEpisodeCounts && (
          <p className="text-xs opacity-75">{member.episodeCount} episodes</p>
        )}
        {seenIn && (
          <div className="mt-1.5 max-w-56 text-xs">
            <p className="opacity-75">Also seen in</p>
            {seenIn.slice(0, 5).map((e) => (
              <Link
                key={e.id}
                to={`/detail/${e.mediaType}/${e.tmdbId}`}
                state={{ backLabel: title }}
                className="block truncate py-1 underline underline-offset-2 hover:text-primary"
              >
                {e.title}
              </Link>
            ))}
            {seenIn.length > 5 && <p className="opacity-75">and {seenIn.length - 5} more</p>}
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

// Windowed horizontal track for large casts. Kept as its own component so the
// virtualizer hook only runs when virtualisation is actually in use.
function VirtualTrack({ members, title, seenIn, blurEpisodeCounts, onSelect }: Omit<CastRowProps, 'titleId'> & {
  seenIn: Map<number, LibraryEntry[]>
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  // Cards are uniform; their height differs only by the optional episode-count and
  // seen-in lines, so a fixed track height per case is enough for absolute positioning.
  const hasEpCounts = members.some((m) => m.episodeCount != null)
  const trackHeight = (hasEpCounts ? 134 : 118) + (members.some((m) => seenIn.has(m.id)) ? 16 : 0)

  const virtualizer = useVirtualizer({
    horizontal: true,
    count: members.length,
    getScrollElement: () => trackRef.current?.parentElement ?? null,
    estimateSize: () => CARD_WIDTH,
    gap: GAP,
    overscan: 6,
  })

  return (
    <div ref={trackRef} style={{ width: virtualizer.getTotalSize(), height: trackHeight, position: 'relative', flexShrink: 0 }}>
      {virtualizer.getVirtualItems().map((vi) => (
        <div
          key={members[vi.index].id}
          // Position with `left`, not `transform`: a transformed ancestor becomes
          // the containing block for the tooltip's position:fixed content and
          // would clip it inside the scroll container. `left` keeps the tooltip
          // anchored to the viewport so it can overflow the row like the flow layout.
          style={{ position: 'absolute', top: 0, left: vi.start, height: '100%', width: CARD_WIDTH }}
        >
          <CastCard member={members[vi.index]} title={title} seenIn={seenIn.get(members[vi.index].id)} blurEpisodeCounts={blurEpisodeCounts} onSelect={onSelect} />
        </div>
      ))}
    </div>
  )
}

export function CastRow({ members, titleId, title, blurEpisodeCounts, onSelect }: CastRowProps) {
  const seenIn = useSeenIn(titleId)
  return (
    <ScrollableRow arrowTop={ARROW_TOP} className="px-1.5 py-2">
      {members.length > VIRTUALIZE_THRESHOLD ? (
        <VirtualTrack members={members} title={title} seenIn={seenIn} blurEpisodeCounts={blurEpisodeCounts} onSelect={onSelect} />
      ) : (
        members.map((m) => (
          <CastCard key={m.id} member={m} title={title} seenIn={seenIn.get(m.id)} blurEpisodeCounts={blurEpisodeCounts} onSelect={onSelect} />
        ))
      )}
    </ScrollableRow>
  )
}
