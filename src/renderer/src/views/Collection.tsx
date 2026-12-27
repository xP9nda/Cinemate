import { useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Archive, ArrowUpDown, ChevronDown, Plus, Trash2, Search, Film, Tv, Package, Edit2, X, Filter } from 'lucide-react'
import { COLLECTION_SORTS, contentsLabel, sortCollection, type CollectionSort } from '../lib/collection'
import { useStore } from '../lib/store'
import { cn, fmtDate, posterUrl } from '../lib/utils'
import { EmptyState } from '../components/shared/EmptyState'
import { useVisibleCount } from '../components/shared/LoadMore'
import { CollectionForm, FORMAT_LABELS, FORMAT_COLORS } from '../components/shared/CollectionForm'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { SortDirection, type SortDir } from '../components/shared/SortDirection'
import { TabButtons } from '../components/shared/TabButtons'
import { useSavedChoice } from './Stats'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover'
import { ScrollArea } from '../components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { toast } from 'sonner'
import type { CollectionEntry, CollectionFilm, CollectionFormat, MediaType } from '../types'

/** The posters of a box set on a pile, the first on top. */
function PosterPile({ films }: { films: CollectionFilm[] }) {
  return (
    <span className="relative block h-20 w-14 mr-2">
      {films.slice(0, 3).map((film, i) => (
        <span
          key={film.mediaId}
          className={cn(
            'absolute inset-0 origin-right rounded-lg overflow-hidden bg-secondary ring-2 ring-card flex items-center justify-center',
            ['z-[2]', 'z-[1] translate-x-[5px] scale-[.94] brightness-[.65]', 'translate-x-[10px] scale-[.88] brightness-[.4]'][i]
          )}
        >
          {film.posterPath
            ? <img src={posterUrl(film.posterPath, 'w92')} alt="" className="w-full h-full object-cover" />
            : <Package className="h-6 w-6 text-muted-foreground/40" />}
        </span>
      ))}
    </span>
  )
}

/** The films of a box set, each opening its own page. */
function BoxFilms({ films, onOpen }: { films: CollectionFilm[]; onOpen: (mediaId: string) => void }) {
  return (
    <ul>
      {films.map((film) => (
        <li key={film.mediaId}>
          <button
            className="flex w-full items-center gap-3 p-1.5 rounded-lg text-left text-sm cursor-pointer hover:bg-secondary transition-colors"
            onClick={() => onOpen(film.mediaId)}
          >
            <span className="h-12 w-8 rounded overflow-hidden flex-shrink-0 bg-secondary flex items-center justify-center">
              {film.posterPath
                ? <img src={posterUrl(film.posterPath, 'w92')} alt="" className="w-full h-full object-cover" />
                : <Film className="h-3.5 w-3.5 text-muted-foreground/40" />}
            </span>
            <span className="min-w-0 break-words">{film.title}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function Collection() {
  const navigate = useNavigate()
  const collection = useStore(s => s.collection)
  const removeCollectionEntry = useStore(s => s.removeCollectionEntry)

  const [query, setQuery] = useState('')
  const [formatFilter, setFormatFilter] = useState<CollectionFormat | 'all'>('all')
  const [typeFilter, setTypeFilter] = useState<MediaType | 'all'>('all')
  const [sort, setSort] = useSavedChoice<CollectionSort>('cinemate-collection-sort', COLLECTION_SORTS, 'addedDate')
  const [sortDir, setSortDir] = useSavedChoice<SortDir>('cinemate-collection-sort-dir', ['asc', 'desc'], 'desc')
  const [addOpen, setAddOpen] = useState(false)
  const [editEntry, setEditEntry] = useState<CollectionEntry | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)

  const filtered = useMemo(() => {
    let items = sortCollection(collection, sort, sortDir)
    if (query.trim()) {
      const q = query.toLowerCase()
      items = items.filter((c) => c.title.toLowerCase().includes(q) || c.films?.some((f) => f.title.toLowerCase().includes(q)) || c.notes.toLowerCase().includes(q))
    }
    if (formatFilter !== 'all') items = items.filter((c) => c.format === formatFilter)
    if (typeFilter !== 'all') items = items.filter((c) => c.mediaType === typeFilter)
    return items
  }, [collection, query, formatFilter, typeFilter, sort, sortDir])

  const listed = [query, formatFilter, typeFilter, sort, sortDir].join()
  const [visibleCount, listEnd] = useVisibleCount(filtered.length, listed)

  const formatCounts = useMemo(() => {
    const counts: Partial<Record<CollectionFormat, number>> = {}
    for (const c of collection) {
      counts[c.format] = (counts[c.format] ?? 0) + 1
    }
    return counts
  }, [collection])

  const handleDelete = async (id: string) => {
    await removeCollectionEntry(id)
    toast.success('Removed from collection')
    setDeleteConfirm(null)
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-border/50">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-serif text-xl font-normal">Collection</h1>
            {collection.length > 0 && (
              <p className="text-xs text-muted-foreground mt-0.5">{collection.length} item{collection.length !== 1 ? 's' : ''}</p>
            )}
          </div>
          <Button size="sm" className="gap-1.5" onClick={() => setAddOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Add Item
          </Button>
        </div>

        {/* Format tabs */}
        {collection.length > 0 && (
          <TabButtons
            options={[
              { value: 'all', label: 'All', count: collection.length },
              ...(Object.keys(formatCounts) as CollectionFormat[])
                .map((fmt) => ({ value: fmt, label: FORMAT_LABELS[fmt], count: formatCounts[fmt] })),
            ]}
            value={formatFilter}
            onChange={setFormatFilter}
            className="my-3"
          />
        )}

        {/* Search, type filter and sort */}
        {collection.length > 0 && <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-32">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search collection..."
              aria-label="Search collection"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8 h-8 text-sm"
            />
          </div>
          <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as MediaType | 'all')}>
            <SelectTrigger aria-label="Type" className="w-32 h-8 text-xs">
              <Filter className="h-3 w-3 mr-1 opacity-60" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="movie">Movies</SelectItem>
              <SelectItem value="tv">TV Shows</SelectItem>
              <SelectItem value="anime">Anime</SelectItem>
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Select value={sort} onValueChange={(v) => setSort(v as CollectionSort)}>
              <SelectTrigger aria-label="Sort by" className="w-40 h-8 text-xs">
                <ArrowUpDown className="h-3 w-3 mr-1 opacity-60" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="addedDate">Date Added</SelectItem>
                <SelectItem value="purchasedDate">Date Purchased</SelectItem>
                <SelectItem value="title">Title</SelectItem>
              </SelectContent>
            </Select>
            <SortDirection value={sortDir} onChange={setSortDir} />
          </div>
          {(query || formatFilter !== 'all' || typeFilter !== 'all') && (
            <Button size="sm" variant="ghost" className="h-8 px-2 text-xs text-muted-foreground" onClick={() => { setQuery(''); setFormatFilter('all'); setTypeFilter('all') }}>
              <X className="h-3 w-3 mr-1" /> Clear
            </Button>
          )}
        </div>}
      </div>

      {/* The key makes another filter start from the top. */}
      <ScrollArea key={listed} className="flex-1">
        <div className="p-4">
          {collection.length === 0 ? (
            <EmptyState
              icon={Archive}
              title="No collection yet"
              description="Track your physical media: Blu-rays, DVDs, 4K discs, VHS and more."
            />
          ) : filtered.length === 0 ? (
            <EmptyState icon={Search} title="No results" description="Try adjusting your search or filters." />
          ) : (
            <>
            <div className="grid auto-rows-fr gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
              {filtered.slice(0, visibleCount).map((item) => {
                // Linked by its id, so it opens even when the title isn't in the library.
                const contents = contentsLabel(item)
                const openTitle = (mediaId: string) =>
                  navigate(`/detail/${mediaId.replace(':', '/')}`, { state: { backLabel: 'Collection' } })
                // A box set has no page of its own: its films are the links.
                const open = item.mediaId && !item.films ? () => openTitle(item.mediaId!) : undefined
                return (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl bg-card border border-border/40 hover:border-border transition-colors"
                  >
                    <Popover modal>
                    <div className="flex gap-3">
                    {/* Poster - the button with the number of films does the same for the keyboard */}
                    {item.films ? (
                      <PopoverTrigger tabIndex={-1} aria-hidden className="flex-shrink-0 self-start cursor-pointer hover:opacity-80 transition-opacity">
                        <PosterPile films={item.films} />
                      </PopoverTrigger>
                    ) : <div
                      className={cn(
                        'h-20 w-14 rounded-lg overflow-hidden flex-shrink-0 bg-secondary flex items-center justify-center',
                        open && 'cursor-pointer hover:opacity-80 transition-opacity'
                      )}
                      onClick={open}
                    >
                      {item.posterPath ? (
                        <img src={posterUrl(item.posterPath, 'w92')} alt={item.title} className="w-full h-full object-cover" />
                      ) : (
                        <Package className="h-6 w-6 text-muted-foreground/40" />
                      )}
                    </div>}

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {open ? (
                            <button className="max-w-full text-sm font-medium text-left cursor-pointer hover:text-primary transition-colors" onClick={open}>
                              <span className="line-clamp-2 break-words" title={item.title}>{item.title}</span>
                            </button>
                          ) : (
                            <p className="text-sm font-medium line-clamp-2 break-words" title={item.title}>{item.title}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full font-medium', FORMAT_COLORS[item.format])}>
                              {FORMAT_LABELS[item.format]}
                            </span>
                            {item.mediaType === 'movie' ? (
                              <Film className="h-3 w-3 text-muted-foreground/50" />
                            ) : (
                              <Tv className="h-3 w-3 text-muted-foreground/50" />
                            )}
                            {item.films ? (
                              <PopoverTrigger asChild>
                                <Button size="sm" variant="secondary" className="h-6 gap-1 px-2 text-[11px]" aria-label={`${contents} in ${item.title}`}>
                                  {contents}
                                  <ChevronDown className="h-3 w-3" />
                                </Button>
                              </PopoverTrigger>
                            ) : contents && <span className="text-[11px] text-muted-foreground">{contents}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 flex-shrink-0">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="h-8 w-8 text-muted-foreground hover:text-foreground"
                            onClick={() => setEditEntry(item)}
                            aria-label={`Edit ${item.title}`}
                          >
                            <Edit2 className="h-3 w-3" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            onClick={() => setDeleteConfirm(item.id)}
                            aria-label={`Remove ${item.title}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>

                      {item.purchasedDate && (
                        <p className="text-[11px] text-muted-foreground mt-1">
                          Purchased {fmtDate(item.purchasedDate)}
                        </p>
                      )}
                      {item.notes && (
                        <p className="text-[11px] text-muted-foreground mt-0.5 truncate italic">{item.notes}</p>
                      )}
                    </div>
                    </div>
                    {item.films && (
                      <PopoverContent align="start" className="w-72 max-h-[min(20rem,var(--radix-popover-content-available-height))] p-1.5">
                        <BoxFilms films={item.films} onOpen={openTitle} />
                      </PopoverContent>
                    )}
                    </Popover>
                  </div>
                )
              })}
            </div>
            {listEnd}
            </>
          )}
        </div>
      </ScrollArea>

      {/* Add dialog */}
      <Dialog open={addOpen} onOpenChange={(v) => !v && setAddOpen(false)}>
        <DialogContent className="max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
          <DialogHeader><DialogTitle>Add to Collection</DialogTitle></DialogHeader>
          <CollectionForm onClose={() => setAddOpen(false)} onSaved={() => setAddOpen(false)} />
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={!!editEntry} onOpenChange={(v) => !v && setEditEntry(null)}>
        <DialogContent className="max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
          <DialogHeader><DialogTitle>Edit Item</DialogTitle></DialogHeader>
          {editEntry && (
            <CollectionForm
              existing={editEntry}
              onClose={() => setEditEntry(null)}
              onSaved={() => setEditEntry(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation dialog */}
      <ConfirmDialog
        open={!!deleteConfirm}
        title="Remove from collection?"
        action="Remove"
        destructive
        onConfirm={() => { if (deleteConfirm) void handleDelete(deleteConfirm) }}
        onClose={() => setDeleteConfirm(null)}
      >
        {deleteConfirm
          ? `"${collection.find((i) => i.id === deleteConfirm)?.title}" will be removed from your collection.`
          : 'This item will be removed from your collection.'} This cannot be undone.
      </ConfirmDialog>
    </div>
  )
}
