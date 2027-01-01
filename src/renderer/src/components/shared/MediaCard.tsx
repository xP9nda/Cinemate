import { useState, useRef, memo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, Bookmark, Star, Edit2, Trash2, MoreHorizontal, Archive, List, Play, X, RotateCcw, Undo2, Repeat2, MessageSquare, type LucideIcon } from 'lucide-react'
import { cn, entryOf, posterUrl, releaseYear, fmtRating, fmtDate, statusLabel } from '../../lib/utils'
import { isAnime } from '../../lib/tmdb'
import { useStore } from '../../lib/store'
import type { MediaTarget } from '../../lib/mediaActions'
import { Skeleton } from '../ui/skeleton'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator
} from '../ui/dropdown-menu'
import { Tooltip, TooltipTrigger, TooltipContent, HoverTooltip } from '../ui/tooltip'
import { LogEntryModal } from './LogEntryModal'
import { LogAllDialog } from './LogAllDialog'
import { CollectionForm } from './CollectionForm'
import { ListPicker } from './ListPicker'
import { MediaPanel } from './MediaPanel'
import type { TMDbSearchResult, MediaType, LibraryEntry, WatchHistoryEntry, WatchStatus } from '../../types'

interface MediaCardProps {
  // Provide one of these two
  item?: TMDbSearchResult
  entry?: LibraryEntry
  backLabel?: string
  // Library-only actions - pass the entry so callers can use stable callbacks
  onEdit?: (entry: LibraryEntry) => void
  onDelete?: (entry: LibraryEntry) => void
  onUndoRewatch?: (entry: LibraryEntry) => void
  onUndrop?: (entry: LibraryEntry) => void
  // Detach this card from its container (removing a list item). Unlike the
  // library actions above this needs no library entry, so it still works for a
  // list item that was never added to the library.
  onRemove?: () => void
  removeLabel?: string
  // Plays of this title. Shows a rewatch badge once there's more than one; the
  // caller passes it because counting means scanning watch history, which is far
  // cheaper done once for a whole grid than per card.
  playCount?: number
  // Surface an indicator when the entry carries a review.
  showReview?: boolean
  width?: number   // omit for fluid/grid usage; set explicitly for scroll rows
  showDates?: boolean
  // Extra context line under the title - the person page uses it for the role
  // played on that title ("Director, Writer", "Ellen Ripley").
  subtitle?: string
  className?: string
}

function detectType(item: TMDbSearchResult): MediaType {
  if (item.media_type !== 'tv') return 'movie'
  return isAnime(item) ? 'anime' : 'tv'
}

// Narrow cards have no room for four at full size, so they shrink.
const QUICK_ACTION = 'h-auto w-7 min-w-0 shrink aspect-square rounded-full backdrop-blur-sm border transition-colors'

function ListButton({ itemId, target }: { itemId: string; target: MediaTarget }) {
  const listed = useStore(s => s.lists.some((l) => !l.rules?.enabled && l.itemIds.includes(itemId)))
  const label = listed ? 'In a list (click to change)' : 'Add to list'
  return (
    <ListPicker itemId={itemId} target={target} align="start" modal>
      <HoverTooltip label={label}>
        <Button
          size="icon-sm"
          variant="ghost"
          className={cn(
            QUICK_ACTION,
            listed
              ? 'bg-info/70 border-info hover:bg-info'
              : 'bg-black/40 border-white/20 hover:bg-info hover:border-info'
          )}
          onClick={(e) => e.stopPropagation()}
          aria-label={label}
        >
          <List className="h-3.5 w-3.5 text-white" />
        </Button>
      </HoverTooltip>
    </ListPicker>
  )
}

export const MediaCard = memo(function MediaCard({
  item, entry: entryProp, backLabel, onEdit, onDelete, onUndoRewatch, onUndrop, onRemove, removeLabel,
  playCount, showReview, width, showDates, subtitle, className
}: MediaCardProps) {
  const navigate = useNavigate()

  const id = entryProp ? entryProp.tmdbId : item!.id
  // Targeted selectors - each card only re-renders when its own slice of state changes
  const entry = useStore(s => entryProp ? s.library[entryProp.id] : entryOf(s.library, item!.media_type, id))
  // A show in the library stays what it was added as, whatever TMDb's data says.
  const mediaType = (entryProp ?? entry)?.mediaType ?? detectType(item!)
  const libId = entryProp?.id ?? `${mediaType}:${id}`
  const title = entryProp ? entryProp.title : (item?.title || item?.name || 'Untitled')
  const year = entryProp
    ? (entryProp.releaseYear ? String(entryProp.releaseYear) : undefined)
    : releaseYear(item?.release_date || item?.first_air_date)
  const imgSrc = entryProp
    ? posterUrl(entryProp.posterPath, 'w300')
    : posterUrl(item?.poster_path, 'w300')
  const backdropPath = entryProp ? entryProp.backdropPath : item?.backdrop_path
  const posterPath = entryProp ? entryProp.posterPath : (item?.poster_path ?? null)

  const ratingSystem = useStore(s => s.settings.ratingSystem)
  const inCollection = useStore(s => s.collectionMediaIds.has(libId))
  const reconcileMovieLog = useStore(s => s.reconcileMovieLog)
  const toggleWatchlist = useStore(s => s.toggleWatchlist)

  // Full media reference carrying whatever metadata this card has (genre_ids from a
  // search result, runtime from a library entry) so quick actions never create a
  // metadata-poor entry. Every action below funnels through a store action with it.
  const target: MediaTarget = {
    mediaType,
    tmdbId: id,
    title,
    posterPath,
    backdropPath: backdropPath ?? null,
    releaseYear: year ? Number(year) : (entryProp?.releaseYear ?? null),
    genreIds: entryProp?.genreIds ?? item?.genre_ids,
    runtime: entryProp?.runtime ?? null,
  }

  const [imgLoaded, setImgLoaded] = useState(false)
  const [imgError, setImgError] = useState(false)
  const [collectionFormOpen, setCollectionFormOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [tvConfirmOpen, setTvConfirmOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  // Only mount the menu and list picker Roots the first time the card is hovered. A Root
  // installs popper + portal context even when closed, which is wasted on cards
  // the user never interacts with.
  const [menuMounted, setMenuMounted] = useState(false)
  const justClosedModal = useRef(false)

  const hasLibraryActions = !!(onEdit || onDelete || onUndoRewatch || onUndrop)
  // Both read the live entry, so they appear only for titles actually in the
  // library - a list item that was never added has neither plays nor a review.
  const showRewatchBadge = (playCount ?? 0) > 1
  const showReviewBadge = !!showReview && !!entry?.review?.trim()

  const flagModalClose = () => {
    justClosedModal.current = true
    setTimeout(() => { justClosedModal.current = false }, 100)
  }

  const handleAddToCollection = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (inCollection) { navigate('/collection'); return }
    setCollectionFormOpen(true)
  }

  const handleWatch = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (mediaType === 'movie') {
      setLogOpen(true)
    } else {
      setTvConfirmOpen(true)
    }
  }

  const handleLogSaved = async (histEntry: WatchHistoryEntry) => {
    await reconcileMovieLog(target, histEntry)
  }

  const handleWatchlist = async (e: React.MouseEvent) => {
    e.stopPropagation()
    await toggleWatchlist(target)
  }

  const handleClick = () => {
    const path = `/detail/${mediaType}/${id}`
    // A film series also has a card for the page it is on; opening that again would only clog Back.
    if (justClosedModal.current || window.location.hash === `#${path}`) return
    navigate(path, { state: { backLabel } })
  }

  const handleContextMenu = (e: React.MouseEvent) => {
    // Right clicks in this card's own dialogs and menus reach it too.
    if (!e.currentTarget.contains(e.target as Node)) return
    e.preventDefault()
    setMenuMounted(true)
    setPanelOpen(true)
  }

  return (
    <div
      className={cn(
        'group relative rounded-lg cursor-pointer focus-within:ring-2 focus-within:ring-ring',
        width != null && 'flex-shrink-0',
        className
      )}
      style={width != null ? { width } : undefined}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onPointerEnter={!menuMounted ? () => setMenuMounted(true) : undefined}
      onFocus={!menuMounted ? () => setMenuMounted(true) : undefined}
    >
      <div className="relative w-full aspect-[2/3] rounded-lg overflow-hidden bg-secondary ring-1 ring-border/40 group-hover:ring-primary/50 transition-all duration-200">
        {imgSrc && !imgLoaded && !imgError && <Skeleton className="absolute inset-0 w-full h-full" />}
        {imgSrc && !imgError ? (
          <img
            src={imgSrc}
            alt={`${title} poster`}
            className={cn(
              'absolute inset-0 w-full h-full object-cover transition-all duration-300 group-hover:scale-[1.03]',
              imgLoaded ? 'opacity-100' : 'opacity-0'
            )}
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgError(true)}
            loading="lazy"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-secondary text-muted-foreground text-xs p-2 text-center">
            {title}
          </div>
        )}

        {/* Status badge - top left */}
        {entry && (
          <div className="absolute top-1.5 left-1.5 z-10">
            <StatusBadge status={entry.status} />
          </div>
        )}

        {/* Top-right hover actions: remove-from-container button, then the
            library menu (mounted lazily on first hover). */}
        {(onRemove || (hasLibraryActions && menuMounted)) && (
          <div className="absolute top-1.5 right-1.5 z-20 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
            {onRemove && (
              <Button
                size="icon-sm"
                variant="ghost"
                className="h-6 w-6 bg-black/50 hover:bg-destructive/80 text-white rounded-md"
                onClick={(e) => { e.stopPropagation(); onRemove() }}
                aria-label={removeLabel ?? 'Remove'}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            )}
            {hasLibraryActions && menuMounted && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="h-6 w-6 bg-black/50 hover:bg-black/70 text-white rounded-md"
                  aria-label={`More actions for ${title}`}
                >
                  <MoreHorizontal className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {onEdit && entry && (
                  <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onEdit(entry) }}>
                    <Edit2 className="h-3.5 w-3.5 mr-2" /> Edit
                  </DropdownMenuItem>
                )}
                {onUndoRewatch && entry && (
                  <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onUndoRewatch(entry) }}>
                    <RotateCcw className="h-3.5 w-3.5 mr-2" /> Undo rewatch
                  </DropdownMenuItem>
                )}
                {onUndrop && entry && (
                  <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onUndrop(entry) }}>
                    <Undo2 className="h-3.5 w-3.5 mr-2" /> Undo drop
                  </DropdownMenuItem>
                )}
                {(onEdit || onUndoRewatch || onUndrop) && onDelete && <DropdownMenuSeparator />}
                {onDelete && entry && (
                  <DropdownMenuItem
                    onClick={(e) => { e.stopPropagation(); onDelete(entry) }}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-2" /> Remove
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            )}
          </div>
        )}

        {/* Bottom gradient - always shows title/meta; hover reveals quick actions above. */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/80 to-transparent pt-12 pb-2.5 px-2.5">
          {/* Quick actions - reserved space so title position never shifts. */}
          <div className="flex items-center gap-1 mb-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200 pointer-events-none group-hover:pointer-events-auto focus-within:pointer-events-auto has-[[aria-expanded=true]]:opacity-100">
            <HoverTooltip label="Mark as watched">
              <Button
                size="icon-sm"
                variant="ghost"
                className={cn(
                  QUICK_ACTION,
                  entry?.status === 'watched'
                    ? 'bg-primary/80 border-primary hover:bg-primary'
                    : 'bg-black/40 border-white/20 hover:bg-primary hover:border-primary'
                )}
                onClick={handleWatch}
                aria-label="Mark as watched"
              >
                <Eye className="h-3.5 w-3.5 text-white" />
              </Button>
            </HoverTooltip>
            <HoverTooltip label={entry?.status === 'watchlist' ? 'Remove from watchlist' : 'Add to watchlist'}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={cn(
                  QUICK_ACTION,
                  entry?.status === 'watchlist'
                    ? 'bg-teal/70 border-teal hover:bg-teal'
                    : 'bg-black/40 border-white/20 hover:bg-teal hover:border-teal'
                )}
                onClick={handleWatchlist}
                aria-label={entry?.status === 'watchlist' ? 'Remove from watchlist' : 'Add to watchlist'}
              >
                <Bookmark className={cn('h-3.5 w-3.5 text-white', entry?.status === 'watchlist' && 'fill-white')} />
              </Button>
            </HoverTooltip>
            <HoverTooltip label={inCollection ? 'In collection (click to view)' : 'Add to collection'}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={cn(
                  QUICK_ACTION,
                  inCollection
                    ? 'bg-warning/60 border-warning hover:bg-warning/80'
                    : 'bg-black/40 border-white/20 hover:bg-warning/60 hover:border-warning'
                )}
                onClick={handleAddToCollection}
                aria-label={inCollection ? 'In collection' : 'Add to collection'}
              >
                <Archive className="h-3.5 w-3.5 text-white" />
              </Button>
            </HoverTooltip>
            {menuMounted && <ListButton itemId={libId} target={target} />}
          </div>

          {/* Rewatch / review indicators. Their own row above the rating so a
              card without them renders exactly as it did before. */}
          {(showRewatchBadge || showReviewBadge) && (
            <div className="flex items-center gap-1 mb-1">
              {showRewatchBadge && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] text-white">
                      <Repeat2 className="h-2.5 w-2.5" /> {playCount}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{playCount} plays</TooltipContent>
                </Tooltip>
              )}
              {showReviewBadge && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center justify-center rounded-full bg-black/65 px-1 py-0.5">
                      <MessageSquare className="h-2.5 w-2.5 text-white" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>Has review</TooltipContent>
                </Tooltip>
              )}
            </div>
          )}

          {/* Always-visible info */}
          {entry?.userRating != null && (
            <span className="flex items-center gap-0.5 text-[10px] text-warning font-medium ml-auto">
              <Star className="h-2.5 w-2.5 fill-warning" />
              {fmtRating(entry.userRating, ratingSystem)}
            </span>
          )}
          {/* A click on it reaches the card, which makes this how the keyboard opens the title. */}
          <button className="block text-[11px] font-semibold text-white text-left leading-tight cursor-pointer">
            <span className="line-clamp-2">{title}</span>
          </button>
          <div className="flex items-center justify-between mt-0.5">
            {year && <p className="text-[10px] text-white/70 leading-tight">{year}</p>}
          </div>
          {subtitle && (
            <p className="text-[10px] text-white/60 leading-tight line-clamp-2 mt-0.5" title={subtitle}>
              {subtitle}
            </p>
          )}
          {showDates && entry && (
            <div className="mt-1 space-y-0.5">
              {entry.watchedDate && (
                <p className="text-[10px] text-white/60 leading-tight">
                  Watched {fmtDate(entry.watchedDate, 'MMM d, yyyy')}
                </p>
              )}
              <p className="text-[10px] text-white/60 leading-tight">
                Added {fmtDate(entry.addedDate, 'MMM d, yyyy')}
              </p>
            </div>
          )}
        </div>
      </div>

      {menuMounted && (
        <MediaPanel open={panelOpen} onClose={() => setPanelOpen(false)} target={target} entry={entry} onOpenPage={handleClick} />
      )}

      {/* Log watch modal (movies) */}
      {logOpen && (
        <LogEntryModal
          open={logOpen}
          onClose={() => { setLogOpen(false); flagModalClose() }}
          mediaId={libId}
          mediaTitle={title}
          onSaved={handleLogSaved}
        />
      )}

      {tvConfirmOpen && (
        <LogAllDialog target={target} onClose={() => { setTvConfirmOpen(false); flagModalClose() }} />
      )}

      {/* Add to collection dialog - lazy-mounted */}
      {collectionFormOpen && (
        <Dialog open={collectionFormOpen} onOpenChange={(v) => { if (!v) { setCollectionFormOpen(false); flagModalClose() } }}>
          <DialogContent className="max-w-md" aria-describedby={undefined} onClick={(e) => e.stopPropagation()} onOpenAutoFocus={(e) => e.preventDefault()}>
            <DialogHeader>
              <DialogTitle>Add to Collection</DialogTitle>
            </DialogHeader>
            <CollectionForm
              initial={{ mediaId: libId, title, posterPath, mediaType }}
              onClose={() => { setCollectionFormOpen(false); flagModalClose() }}
              onSaved={() => { setCollectionFormOpen(false); flagModalClose() }}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
})

const STATUS_ICONS: Record<WatchStatus, LucideIcon> = {
  watched: Eye, watchlist: Bookmark, in_progress: Play, dropped: X,
}

function StatusBadge({ status }: { status: WatchStatus }) {
  const Icon = STATUS_ICONS[status]
  if (!Icon) return null
  return (
    <div className="inline-flex items-center gap-1 rounded-full bg-black/65 px-1.5 py-0.5">
      <Icon className="h-2.5 w-2.5 text-white/80" />
      <span className="text-[10px] font-mono text-white font-medium">{statusLabel(status)}</span>
    </div>
  )
}

export function MediaCardSkeleton({ width }: { width?: number }) {
  return (
    <div className="flex-shrink-0 rounded-lg overflow-hidden bg-secondary ring-1 ring-border/40" style={{ width }}>
      <div className="relative w-full aspect-[2/3]">
        <Skeleton className="absolute inset-0 w-full h-full" />
      </div>
    </div>
  )
}
