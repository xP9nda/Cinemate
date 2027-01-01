import React, { useState, useRef, useCallback } from 'react'
import JSZip from 'jszip'
import { Upload, AlertCircle, CheckCircle2, Loader2, Film, Tv, BookmarkPlus, List, Package, X, OctagonX, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Progress } from './ui/progress'
import { ScrollArea } from './ui/scroll-area'
import { useStore } from '../lib/store'
import * as db from '../lib/db'
import {
  parseLetterboxdFiles,
  parseTraktFiles,
  parseHistoryCsv,
  parseWatchlistCsv,
  type ImportSource,
  type ParsedImport,
  type RawImportItem,
} from '../lib/importHelpers'
import { lookUpItem, mergeImport, movieFinder } from '../lib/importer'
import { mapLimit } from '../lib/utils'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialSource?: ImportSource
}

type Step = 'source' | 'files' | 'preview' | 'importing' | 'done'

interface ImportProgress {
  current: number
  total: number
  label: string
}

interface ImportResult {
  imported: number
  merged: number
  skipped: number
  failed: string[]
  listsImported: number
  collectionImported: number
  stopped: boolean
}

interface ImportOptions {
  watched: boolean
  watchlist: boolean
  lists: boolean
  collection: boolean
}

/**
 * Read every file out of the ZIP and key by its full relative path (lowercased
 * for matching). We DO NOT collapse to basename - Letterboxd's `deleted/diary.csv`
 * would otherwise clobber the real `diary.csv`.
 */
async function extractZip(file: File): Promise<Record<string, string>> {
  const arrayBuffer = await file.arrayBuffer()
  const zip = await JSZip.loadAsync(arrayBuffer)
  const fileMap: Record<string, string> = {}
  await Promise.all(
    Object.entries(zip.files).map(async ([path, entry]) => {
      if (entry.dir) return
      const normalized = path.replace(/\\/g, '/')
      fileMap[normalized] = await entry.async('string')
    })
  )
  return fileMap
}

function totalPlays(item: RawImportItem): number {
  let n = item.plays.length
  for (const ep of Object.values(item.episodes)) n += ep.plays.length
  return n
}

// Per-field documentation shown on the CSV file-picker step - one widget per
// column the importer actually reads. `hint` is the format / allowed values
// (rendered in parentheses); everything else is filled in from TMDb.
interface CsvFieldInfo {
  name: string
  hint?: string
  desc: string
}

const CSV_HISTORY_FIELDS: CsvFieldInfo[] = [
  { name: 'watched_at', hint: 'ISO 8601 format', desc: 'The datetime you watched the entry' },
  { name: 'type', hint: "'movie' | 'episode'", desc: 'Whether the row is a movie or a TV episode' },
  { name: 'tmdb_id', desc: 'TMDb id of the movie, or of the parent show for episodes' },
  { name: 'season_number', desc: 'The season number (episode rows only)' },
  { name: 'episode_number', desc: 'The episode number within the season (episode rows only)' },
]

const CSV_WATCHLIST_FIELDS: CsvFieldInfo[] = [
  { name: 'listed_at', hint: 'ISO 8601 format', desc: 'When you added the entry to your watchlist' },
  { name: 'type', hint: "'movie' | 'show' | 'episode'", desc: 'The kind of entry being added' },
  { name: 'tmdb_id', desc: 'TMDb id of the movie or show' },
  { name: 'season_number', desc: 'The season number (episode rows only)' },
  { name: 'episode_number', desc: 'The episode number within the season (episode rows only)' },
]

// How to get the file each service exports. The last step, uploading it, is the same.
const EXPORT_STEPS: Partial<Record<ImportSource, React.ReactNode[]>> = {
  letterboxd: [
    <>Visit <span className="font-mono text-primary text-[11px]">letterboxd.com/settings/data/</span></>,
    <>Click <span className="font-medium">Export your data</span></>,
  ],
  trakt: [
    <>Visit <span className="font-mono text-primary text-[11px]">app.trakt.tv/settings/data</span></>,
    <>Click <span className="font-medium">Export</span> next to <span className="font-medium">Raw Export</span></>,
  ],
}

const FILE_HINTS: Record<ImportSource, string> = {
  letterboxd: 'Your Letterboxd export .zip',
  trakt: 'Your Trakt export .zip',
  csv: 'Your watch-history .csv',
  'csv-watchlist': 'Your watchlist .csv',
}

export function ImportDialog({ open, onOpenChange, initialSource }: Props) {
  const apiKey = useStore(s => s.settings.apiKey)

  const [step, setStep] = useState<Step>(() => initialSource ? 'files' : 'source')
  const [source, setSource] = useState<ImportSource | null>(initialSource ?? null)

  React.useEffect(() => {
    if (open && initialSource) {
      setStep('files')
      setSource(initialSource)
    }
  }, [open, initialSource])

  const [parsed, setParsed] = useState<ParsedImport | null>(null)
  const [options, setOptions] = useState<ImportOptions>({ watched: true, watchlist: true, lists: true, collection: true })
  const [progress, setProgress] = useState<ImportProgress>({ current: 0, total: 0, label: '' })
  const [result, setResult] = useState<ImportResult | null>(null)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const cancelSignal = useRef(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const reset = () => {
    setStep(initialSource ? 'files' : 'source')
    setSource(initialSource ?? null)
    setParsed(null)
    setOptions({ watched: true, watchlist: true, lists: true, collection: true })
    setProgress({ current: 0, total: 0, label: '' })
    setResult(null)
    setShowCancelConfirm(false)
    cancelSignal.current = false
  }

  const handleClose = (v: boolean) => {
    if (!v) reset()
    onOpenChange(v)
  }

  const selectSource = (s: ImportSource) => {
    setSource(s)
    setStep('files')
  }

  const handleFile = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Without this, picking the same file again would do nothing.
    e.target.value = ''
    if (!file) return
    try {
      // CSV imports are a single plain-text file; the others are ZIP exports.
      if (source === 'csv' || source === 'csv-watchlist') {
        const text = await file.text()
        setParsed(source === 'csv' ? parseHistoryCsv(text) : parseWatchlistCsv(text))
        setStep('preview')
        return
      }
      const fileMap = await extractZip(file)
      const parsedImport = source === 'letterboxd'
        ? parseLetterboxdFiles(fileMap)
        : parseTraktFiles(fileMap)
      setParsed(parsedImport)
      setStep('preview')
    } catch {
      toast.error(
        source === 'csv'
          ? 'Failed to read CSV file. Make sure it has watched_at, type, and tmdb_id columns.'
          : source === 'csv-watchlist'
          ? 'Failed to read CSV file. Make sure it has listed_at, type, and tmdb_id columns.'
          : 'Failed to read ZIP file. Make sure you selected the correct export file.'
      )
    }
  }, [source])

  const isCsv = source === 'csv' || source === 'csv-watchlist'
  const counts = parsed ? {
    watched: parsed.items.filter(i => i.status === 'watched' || i.status === 'in_progress').length,
    watchlist: parsed.items.filter(i => i.status === 'watchlist').length,
    movies: parsed.items.filter(i => i.mediaType === 'movie').length,
    shows: parsed.items.filter(i => i.mediaType === 'tv').length,
    episodes: parsed.items.reduce((sum, i) => sum + Object.keys(i.episodes).length, 0),
    episodePlays: parsed.items.reduce(
      (sum, i) => sum + Object.values(i.episodes).reduce((a, ep) => a + ep.plays.length, 0),
      0
    ),
    lists: parsed.lists.length,
    collection: parsed.collectionItems.length,
  } : null

  const doImport = async () => {
    if (!parsed) return
    cancelSignal.current = false
    setStep('importing')

    const items = parsed.items.filter(i => i.status === 'watchlist' ? options.watchlist : options.watched)
    const lists = options.lists ? parsed.lists : []
    // Letterboxd lists name their films without a TMDb id.
    const unknown = lists.flatMap(l => l.items).filter(i => i.tmdbId === null)
    const total = items.length + unknown.length
    let done = 0
    const failed: string[] = []

    // Look everything up first, several at a time. Nothing changes until that is done.
    const lookUp = <I extends { title: string }, R>(titles: I[], find: (item: I) => Promise<R | null>) =>
      mapLimit(titles, 6, async (item) => {
        if (cancelSignal.current) return null
        setProgress({ current: done, total, label: item.title })
        const found = await find(item).catch((err) => {
          console.error('Import error for', item.title, err)
          return null
        })
        if (found === null) failed.push(item.title)
        done++
        return found
      })
    const { library } = useStore.getState()
    const findMovie = movieFinder(library)
    const found = (await lookUp(items, item => lookUpItem(item, library, findMovie))).filter(f => f !== null)
    await lookUp(unknown, async item => (item.tmdbId = await findMovie(item.title, item.year)))
    const stopped = cancelSignal.current

    setProgress({ current: total, total, label: 'Saving...' })
    const outcome = mergeImport(
      found,
      stopped ? [] : lists,
      stopped || !options.collection ? [] : parsed.collectionItems,
      useStore.getState(),
    )
    db.setLibraryEntries(outcome.entries)
    db.setHistoryEntries(outcome.plays)
    db.setLists(outcome.lists)
    db.setCollectionEntries(outcome.collection)

    // Take the name from the export unless the user has already given one here.
    const { settings, updateSettings, init } = useStore.getState()
    if (parsed.profile?.username && (!settings.username || settings.username === 'Guest')) {
      await updateSettings({ username: parsed.profile.username })
    }
    try {
      await init()
    } catch {
      toast.error('The import is not visible yet. Restart Cinemate once your changes are saved.')
    }

    setResult({
      imported: outcome.added,
      merged: outcome.merged,
      skipped: outcome.unchanged,
      failed,
      listsImported: outcome.newLists,
      collectionImported: outcome.collection.length,
      stopped,
    })
    setStep('done')
  }

  return (
    <>
    <Dialog open={open} onOpenChange={step === 'importing' ? undefined : handleClose}>
      <DialogContent
        className="sm:max-w-md max-h-[90vh] overflow-y-auto"
        hideClose={step === 'importing'}
        onInteractOutside={step === 'importing' ? (e) => e.preventDefault() : undefined}
        onEscapeKeyDown={step === 'importing' ? (e) => e.preventDefault() : undefined}
      >
        <DialogHeader>
          <DialogTitle className="text-center">Import from Letterboxd / Trakt / CSV</DialogTitle>
        </DialogHeader>

        {step === 'source' && (
          <div className="space-y-4 pt-1">
            <p className="text-sm text-muted-foreground text-center">Choose where to import from:</p>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => selectSource('letterboxd')}
                className="flex flex-col items-center gap-3 p-5 rounded-xl border border-border/60 bg-card hover:border-primary/50 hover:bg-primary/5 transition-colors cursor-pointer"
              >
                <div className="h-10 w-10 rounded-full bg-[#00e054]/15 flex items-center justify-center">
                  <Film className="h-5 w-5 text-[#00e054]" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium">Letterboxd</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Movies only</p>
                </div>
              </button>
              <button
                onClick={() => selectSource('trakt')}
                className="flex flex-col items-center gap-3 p-5 rounded-xl border border-border/60 bg-card hover:border-primary/50 hover:bg-primary/5 transition-colors cursor-pointer"
              >
                <div className="h-10 w-10 rounded-full bg-[#ed1c24]/15 flex items-center justify-center">
                  <Tv className="h-5 w-5 text-[#ed1c24]" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium">Trakt</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Movies &amp; shows</p>
                </div>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => selectSource('csv')}
                className="flex flex-col items-center gap-3 p-5 rounded-xl border border-border/60 bg-card hover:border-primary/50 hover:bg-primary/5 transition-colors cursor-pointer"
              >
                <div className="h-10 w-10 rounded-full bg-primary/15 flex items-center justify-center">
                  <FileText className="h-5 w-5 text-primary" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium">Watch History CSV</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Watched history</p>
                </div>
              </button>
              <button
                onClick={() => selectSource('csv-watchlist')}
                className="flex flex-col items-center gap-3 p-5 rounded-xl border border-border/60 bg-card hover:border-primary/50 hover:bg-primary/5 transition-colors cursor-pointer"
              >
                <div className="h-10 w-10 rounded-full bg-primary/15 flex items-center justify-center">
                  <BookmarkPlus className="h-5 w-5 text-primary" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium">Watchlist CSV</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">To-watch list</p>
                </div>
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground text-center">
              Not affiliated with or endorsed by Letterboxd or Trakt.
            </p>
          </div>
        )}

        {step === 'files' && source && (
          <div className="space-y-4 pt-1">
            {isCsv ? (
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide text-center">
                  {source === 'csv' ? 'Watch History CSV' : 'Watchlist CSV'}
                </p>
                <p className="text-[11px] text-muted-foreground text-center">
                  These columns are read from your CSV - everything else is filled in from TMDb.
                </p>
                <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                  {(source === 'csv' ? CSV_HISTORY_FIELDS : CSV_WATCHLIST_FIELDS).map((f) => (
                    <div key={f.name} className="rounded-lg border border-border/50 bg-card/50 px-3 py-2">
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <code className="font-mono text-[11px] text-primary">{f.name}</code>
                        {f.hint && (
                          <span className="text-[10px] text-muted-foreground">({f.hint})</span>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">{f.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide text-center">How to export</p>
                <ol className="space-y-2">
                  {[
                    ...(EXPORT_STEPS[source] ?? []),
                    <>Upload the <span className="font-medium">.zip</span> file you receive below</>,
                  ].map((s, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-xs text-muted-foreground">
                      <span className="flex-shrink-0 h-4 w-4 rounded-full bg-primary/15 text-primary text-[10px] font-medium flex items-center justify-center mt-0.5">{i + 1}</span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <button
              onClick={() => fileRef.current?.click()}
              className="w-full flex flex-col items-center gap-2.5 p-6 rounded-xl border-2 border-dashed border-border/60 hover:border-primary/50 hover:bg-primary/5 transition-colors cursor-pointer"
            >
              <Upload className="h-6 w-6 text-muted-foreground" />
              <div className="text-center">
                <p className="text-sm font-medium">Select {isCsv ? 'CSV' : 'ZIP'} file</p>
                <p className="text-xs text-muted-foreground mt-0.5">{FILE_HINTS[source]}</p>
              </div>
            </button>
            <input ref={fileRef} type="file" accept={isCsv ? '.csv' : '.zip'} className="hidden" onChange={handleFile} />
            <Button variant="ghost" size="sm" onClick={() => setStep('source')}>Back</Button>
          </div>
        )}

        {step === 'preview' && parsed && counts && (
          <div className="space-y-4 pt-1">
            <div className="grid grid-cols-2 gap-2">
              {counts.movies > 0 && (
                <div className="flex items-center gap-2.5 p-3 rounded-lg bg-card border border-border/50">
                  <Film className="h-4 w-4 text-primary flex-shrink-0" />
                  <div>
                    <p className="text-sm font-medium">{counts.movies}</p>
                    <p className="text-[11px] text-muted-foreground">Movies</p>
                    {(() => {
                      const totalMoviePlays = parsed.items
                        .filter(i => i.mediaType === 'movie')
                        .reduce((s, i) => s + totalPlays(i), 0)
                      return totalMoviePlays > counts.movies ? (
                        <p className="text-[11px] text-muted-foreground">{totalMoviePlays} plays</p>
                      ) : null
                    })()}
                  </div>
                </div>
              )}
              {counts.shows > 0 && (
                <div className="flex items-center gap-2.5 p-3 rounded-lg bg-card border border-border/50">
                  <Tv className="h-4 w-4 text-primary flex-shrink-0" />
                  <div>
                    <p className="text-sm font-medium">{counts.shows}</p>
                    <p className="text-[11px] text-muted-foreground">TV Shows</p>
                    {counts.episodes > 0 && (
                      <p className="text-[11px] text-muted-foreground">{counts.episodes} unique episodes</p>
                    )}
                    {counts.episodePlays > counts.episodes && (
                      <p className="text-[11px] text-muted-foreground">{counts.episodePlays} plays incl. rewatches</p>
                    )}
                  </div>
                </div>
              )}
              {counts.watchlist > 0 && (
                <div className="flex items-center gap-2.5 p-3 rounded-lg bg-card border border-border/50">
                  <BookmarkPlus className="h-4 w-4 text-primary flex-shrink-0" />
                  <div>
                    <p className="text-sm font-medium">{counts.watchlist}</p>
                    <p className="text-[11px] text-muted-foreground">Watchlist</p>
                  </div>
                </div>
              )}
              {counts.lists > 0 && (
                <div className="flex items-center gap-2.5 p-3 rounded-lg bg-card border border-border/50">
                  <List className="h-4 w-4 text-primary flex-shrink-0" />
                  <div>
                    <p className="text-sm font-medium">{counts.lists}</p>
                    <p className="text-[11px] text-muted-foreground">Lists</p>
                  </div>
                </div>
              )}
              {counts.collection > 0 && (
                <div className="flex items-center gap-2.5 p-3 rounded-lg bg-card border border-border/50">
                  <Package className="h-4 w-4 text-primary flex-shrink-0" />
                  <div>
                    <p className="text-sm font-medium">{counts.collection}</p>
                    <p className="text-[11px] text-muted-foreground">Collection</p>
                  </div>
                </div>
              )}
            </div>

            {parsed.errors.length > 0 && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-warning/10 border border-warning/30 text-xs text-warning">
                <AlertCircle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                <div>{parsed.errors.join('; ')}</div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Import options</p>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <Checkbox
                  checked={options.watched}
                  onCheckedChange={v => setOptions(o => ({ ...o, watched: !!v }))}
                />
                <span className="text-sm">Watched / In-progress ({counts.watched})</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <Checkbox
                  checked={options.watchlist}
                  onCheckedChange={v => setOptions(o => ({ ...o, watchlist: !!v }))}
                />
                <span className="text-sm">Watchlist ({counts.watchlist})</span>
              </label>
              {counts.lists > 0 && (
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <Checkbox
                    checked={options.lists}
                    onCheckedChange={v => setOptions(o => ({ ...o, lists: !!v }))}
                  />
                  <span className="text-sm">Lists ({counts.lists})</span>
                </label>
              )}
              {counts.collection > 0 && (
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <Checkbox
                    checked={options.collection}
                    onCheckedChange={v => setOptions(o => ({ ...o, collection: !!v }))}
                  />
                  <span className="text-sm">Collection ({counts.collection})</span>
                </label>
              )}
            </div>

            <p className="text-[11px] text-muted-foreground">
              Each title is looked up on TMDb - this may take a few minutes for a large library.
              {!apiKey && (
                <span className="text-destructive"> Add your TMDb API key in Settings first.</span>
              )}
            </p>

            <div className="flex gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setStep('files')}>Back</Button>
              <Button
                size="sm"
                className="flex-1"
                onClick={doImport}
                disabled={!apiKey || (!options.watched && !options.watchlist && !options.lists && !options.collection)}
              >
                Import
              </Button>
            </div>
          </div>
        )}

        {step === 'importing' && (
          <div className="space-y-4 pt-2">
            <div className="flex flex-col items-center gap-3 py-4">
              <Loader2 className="h-8 w-8 text-primary animate-spin" />
              <p className="text-sm font-medium">Importing...</p>
              <p className="text-xs text-muted-foreground text-center truncate max-w-full px-2">
                {progress.label}
              </p>
            </div>
            {progress.total > 0 && (
              <div className="space-y-1.5">
                <Progress value={Math.round((progress.current / progress.total) * 100)} aria-label="Import progress" className="h-2" />
                <p className="text-[11px] text-muted-foreground text-right">
                  {progress.current} / {progress.total}
                </p>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground text-center">
              Fetching and caching details from TMDb so they load instantly later.
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="w-full text-muted-foreground hover:text-destructive"
              onClick={() => setShowCancelConfirm(true)}
            >
              <OctagonX className="h-3.5 w-3.5 mr-1.5" />
              Stop import
            </Button>
          </div>
        )}

        {step === 'done' && result && (
          <div className="space-y-4 pt-1">
            <div className="flex flex-col items-center gap-2 py-3">
              <CheckCircle2 className="h-10 w-10 text-green-500" />
              <p className="text-base font-medium">{result.stopped ? 'Import stopped' : 'Import complete'}</p>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2.5 rounded-lg bg-card border border-border/50">
                <p className="text-lg font-semibold text-green-500">{result.imported}</p>
                <p className="text-[11px] text-muted-foreground">Imported</p>
              </div>
              <div className="p-2.5 rounded-lg bg-card border border-border/50">
                <p className="text-lg font-semibold text-primary">{result.merged}</p>
                <p className="text-[11px] text-muted-foreground">Merged</p>
              </div>
              <div className="p-2.5 rounded-lg bg-card border border-border/50">
                <p className="text-lg font-semibold text-destructive">{result.failed.length}</p>
                <p className="text-[11px] text-muted-foreground">Failed</p>
              </div>
            </div>
            {(result.listsImported > 0 || result.collectionImported > 0) && (
              <div className="grid grid-cols-2 gap-2 text-center">
                {result.listsImported > 0 && (
                  <div className="p-2.5 rounded-lg bg-card border border-border/50">
                    <p className="text-lg font-semibold text-green-500">{result.listsImported}</p>
                    <p className="text-[11px] text-muted-foreground">Lists</p>
                  </div>
                )}
                {result.collectionImported > 0 && (
                  <div className="p-2.5 rounded-lg bg-card border border-border/50">
                    <p className="text-lg font-semibold text-green-500">{result.collectionImported}</p>
                    <p className="text-[11px] text-muted-foreground">Collection</p>
                  </div>
                )}
              </div>
            )}
            {result.skipped > 0 && (
              <p className="text-[11px] text-muted-foreground">
                {result.skipped} {result.skipped === 1 ? 'entry was' : 'entries were'} already up to date.
              </p>
            )}
            {result.failed.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">Not found on TMDb, or TMDb could not be reached:</p>
                <ScrollArea className="h-24">
                  <div className="space-y-0.5">
                    {result.failed.map((t, i) => (
                      <div key={i} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <X className="h-3 w-3 text-destructive flex-shrink-0" />
                        {t}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            )}
            <Button className="w-full" onClick={() => handleClose(false)}>Done</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>

    <Dialog open={showCancelConfirm} onOpenChange={setShowCancelConfirm}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>Stop import?</DialogTitle>
          <DialogDescription>
            Items imported so far will be kept. The rest will be skipped.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-2 pt-1">
          <Button variant="ghost" className="flex-1" onClick={() => setShowCancelConfirm(false)}>
            Keep going
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            onClick={() => {
              cancelSignal.current = true
              setShowCancelConfirm(false)
            }}
          >
            Stop
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  )
}
