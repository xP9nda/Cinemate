import { toast } from 'sonner'
import { dayKey, entryOf } from './utils'
import type { LibraryEntry, WatchHistoryEntry, CustomList, AppSettings, CollectionEntry } from '../types'

// ─── In-memory store ─────────────────────────────────────────────────────────
// All user data is loaded from JSON files once and kept in memory. Mutations
// update the in-memory copy immediately and mark its file unsaved; a debounced
// flush writes it, so bursts (mark-season-watched, import) don't trigger N
// full-file rewrites.

let _library: Record<string, LibraryEntry> = {}
let _history: Record<string, WatchHistoryEntry> = {}
let _lists: Record<string, CustomList> = {}
let _settings: Partial<AppSettings> = {}
let _collection: Record<string, CollectionEntry> = {}

/** Everything the user owns: what a backup file holds, and what a start loads. */
export interface UserData {
  settings: Partial<AppSettings>
  library: LibraryEntry[]
  watchHistory: WatchHistoryEntry[]
  lists: CustomList[]
  collection: CollectionEntry[]
}

const currentData = (): UserData => ({
  settings: _settings,
  library: Object.values(_library),
  watchHistory: Object.values(_history),
  lists: Object.values(_lists),
  collection: Object.values(_collection),
})

const USER_FILES = {
  'settings.json': 'settings',
  'library.json': 'library',
  'history.json': 'watchHistory',
  'lists.json': 'lists',
  'collection.json': 'collection',
} as const satisfies Record<string, keyof UserData>
type UserFile = keyof typeof USER_FILES

const byId = <T extends { id: string }>(items: T[]): Record<string, T> =>
  Object.fromEntries(items.map((i) => [i.id, i]))

function replaceData(data: Partial<UserData>): void {
  if (data.settings) _settings = data.settings
  if (data.library) _library = byId(data.library)
  if (data.watchHistory) _history = byId(data.watchHistory)
  if (data.lists) _lists = byId(data.lists)
  if (data.collection) _collection = byId(data.collection)
}

// ─── Saving ──────────────────────────────────────────────────────────────────

const FLUSH_MS = 250
// Hard cap so a sustained burst of mutations (e.g. typing in Settings, scripted
// imports) still flushes regularly instead of indefinitely resetting the timer.
const FLUSH_MAX_MS = 2000
const SAVE_TOAST = 'save-failed'

// Files with changes that are not on disk yet, and those whose last save failed.
const _unsaved = new Map<string, { since: number; timer: ReturnType<typeof setTimeout> }>()
const _failing = new Set<string>()
// Size of each user file, noted whenever it is read or written.
const _fileSizes: Partial<Record<UserFile, number>> = {}
// Set by a factory reset, so nothing still running can write the data back.
let _deleted = false

const isUserFile = (file: string): file is UserFile => file in USER_FILES

function save(file: string, delay = FLUSH_MS): void {
  if (_deleted) return
  const pending = _unsaved.get(file)
  if (pending) clearTimeout(pending.timer)
  const since = pending?.since ?? Date.now()
  const wait = Math.max(0, Math.min(delay, since + FLUSH_MAX_MS - Date.now()))
  _unsaved.set(file, { since, timer: setTimeout(() => { flushFile(file).catch(() => { /* already reported */ }) }, wait) })
}

async function flushFile(file: string): Promise<void> {
  const pending = _unsaved.get(file)
  if (!pending) return
  clearTimeout(pending.timer)
  _unsaved.delete(file)
  if (!isUserFile(file)) {
    // Shared cache file: losing it only means asking TMDb again.
    await writeSharedCache(file).catch(() => { /* best-effort */ })
    return
  }
  try {
    const text = JSON.stringify(currentData()[USER_FILES[file]], null, 2)
    await window.electron.storage.writeFile(file, text)
    _fileSizes[file] = text.length
    if (_failing.delete(file) && _failing.size === 0) {
      toast.success('Your changes are saved', { id: SAVE_TOAST, duration: 4000 })
    }
  } catch (err) {
    console.error(`Saving ${file} failed:`, err)
    // Keep trying. A change made in the meantime has already queued its own save.
    if (!_unsaved.has(file)) save(file, FLUSH_MAX_MS)
    _failing.add(file)
    toast.error('Your latest changes could not be saved to disk. Still trying...', { id: SAVE_TOAST, duration: Infinity })
    throw err
  }
}

/** Write everything still unsaved. Throws if a file can't be written; it stays queued and is retried. */
export async function flushPendingWrites(): Promise<void> {
  const results = await Promise.allSettled([..._unsaved.keys()].map(flushFile))
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) throw failed.reason
}

// Best-effort flush on reload/window-close (beforeunload doesn't await IPC).
// The authoritative pre-quit flush is the `app:flush-pending` handshake below:
// main pauses `app.quit()` until we ack, so the IPC round-trip actually
// completes and pending writes hit disk.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => { flushPendingWrites().catch(() => { /* already reported */ }) })
  window.electron.app.onFlushPending(async () => {
    try { await flushPendingWrites() } catch { /* already reported */ }
    window.electron.app.flushComplete()
  })
}

// ─── Loading ─────────────────────────────────────────────────────────────────

/**
 * A user file's contents, or `empty` when it doesn't exist yet. Any other problem
 * is thrown: starting with blank data would overwrite the real file on the next save.
 */
async function readUserFile<T extends object>(file: UserFile, empty: T): Promise<T> {
  const raw = await window.electron.storage.readFile(file)
  if (raw == null) return empty
  _fileSizes[file] = raw.length
  try {
    const data = JSON.parse(raw)
    if (data && typeof data === 'object' && Array.isArray(data) === Array.isArray(empty)) return data
  } catch { /* reported below */ }
  throw new Error(`${file} is damaged and can't be read.`)
}

export async function initStorage(): Promise<UserData> {
  // Unsaved changes first: what is read below replaces everything in memory.
  await flushPendingWrites()

  const [settings, library, watchHistory, lists, collection] = await Promise.all([
    readUserFile<Partial<AppSettings>>('settings.json', {}),
    readUserFile<LibraryEntry[]>('library.json', []),
    readUserFile<WatchHistoryEntry[]>('history.json', []),
    readUserFile<CustomList[]>('lists.json', []),
    readUserFile<CollectionEntry[]>('collection.json', []),
    ...SHARED_CACHE_FILES.map(readSharedCache),
  ])
  replaceData({ settings, library, watchHistory, lists, collection })
  return currentData()
}

// ─── User data ───────────────────────────────────────────────────────────────

export function setSettings(patch: Partial<AppSettings>): void {
  _settings = { ..._settings, ...patch }
  save('settings.json')
}

export function setLibraryEntries(entries: LibraryEntry[]): void {
  for (const e of entries) _library[e.id] = e
  save('library.json')
}

export function removeLibraryEntry(id: string): void {
  delete _library[id]
  save('library.json')
}

export function setHistoryEntries(entries: WatchHistoryEntry[]): void {
  for (const e of entries) _history[e.id] = e
  save('history.json')
}

export function removeHistoryEntries(ids: Iterable<string>): void {
  for (const id of ids) delete _history[id]
  save('history.json')
}

export function setLists(lists: CustomList[]): void {
  for (const l of lists) _lists[l.id] = l
  save('lists.json')
}

export function removeList(id: string): void {
  delete _lists[id]
  save('lists.json')
}

export function setCollectionEntries(entries: CollectionEntry[]): void {
  for (const e of entries) _collection[e.id] = e
  save('collection.json')
}

export function removeCollectionEntry(id: string): void {
  delete _collection[id]
  save('collection.json')
}

// ─── Backup / restore ────────────────────────────────────────────────────────

export function exportAll(): UserData {
  return currentData()
}

const BACKUP_DIR = 'cinemate-backups'   // main/index.ts moves and deletes it with the data
const BACKUPS_KEPT = 7

/** Once a day, keep a copy of everything that "Import Backup" can read. */
export async function backUpDaily(): Promise<void> {
  const data = exportAll()
  if (data.library.length === 0) return   // or a wiped library would push the good copies out
  const name = `cinemate-backup-${dayKey()}.json`
  const names = (await window.electron.storage.listDir(BACKUP_DIR)).map((f) => f.name)
    .filter((n) => /^cinemate-backup-\d{4}-\d\d-\d\d\.json$/.test(n)).sort()
  if (names.includes(name)) return
  await window.electron.storage.writeFile(`${BACKUP_DIR}/${name}`, JSON.stringify(data, null, 2))
  for (const old of names.slice(0, -(BACKUPS_KEPT - 1))) await window.electron.storage.deleteFile(`${BACKUP_DIR}/${old}`)
}

/** Replace the user's data with a backup's. Sections the backup doesn't have are left alone. */
export async function importAll(data: Partial<UserData>): Promise<void> {
  const previous = currentData()
  const files = (Object.keys(USER_FILES) as UserFile[]).filter((f) => data[USER_FILES[f]])
  try {
    replaceData(data)
    files.forEach((f) => save(f))
    await flushPendingWrites()
  } catch (err) {
    // Half a restore would be worse than none: go back, on disk too.
    replaceData(previous)
    files.forEach((f) => save(f))
    throw err
  }
}

/** Empty the library, history, lists and collection. Settings stay. */
export async function clearAllUserData(): Promise<void> {
  await importAll({ library: [], watchHistory: [], lists: [], collection: [] })
}

export async function deleteEntireDataFolder(): Promise<void> {
  for (const { timer } of _unsaved.values()) clearTimeout(timer)
  _unsaved.clear()
  _deleted = true
  try {
    await window.electron.storage.deleteDataDir()
  } catch (err) {
    // Still here, so keep saving.
    _deleted = false
    Object.keys(USER_FILES).forEach((f) => save(f))
    throw err
  }
}

// ─── Data directory ──────────────────────────────────────────────────────────

/** Size of the user's data files (in characters, which for this data is within a percent of bytes). */
export function getDataSizeBytes(): number {
  return Object.values(_fileSizes).reduce((sum, n) => sum + n, 0)
}

export async function getDataDir(): Promise<string> {
  return window.electron.storage.getDataDir()
}

export async function setDataDir(dir: string): Promise<void> {
  await flushPendingWrites()
  await window.electron.storage.migrateDataDir(dir)
}

// ─── TMDb cache ──────────────────────────────────────────────────────────────
// Titles, seasons and people each have a file of their own, read when something
// asks for them: a well-used cache runs to hundreds of files and a hundred
// megabytes, far too much to load on every start. Searches, discovery pages and
// genre names are small and share one file per kind.

type StoredCacheEntry = { key: string; data: unknown; fetchedAt: number; ttl: number }
type CacheEntry = StoredCacheEntry & { bytes?: number }
const _cache = new Map<string, CacheEntry>()

export type CacheCategory = 'search' | 'detail' | 'season' | 'genre' | 'person' | 'discovery' | 'library'

// Where each kind of response lives: a folder of files, or one shared file.
const CACHE_PLACES: Record<CacheCategory, string> = {
  search: 'cache/searches.json',
  detail: 'cache/detail',
  season: 'cache/season',
  genre: 'cache/genres.json',
  person: 'cache/person',
  discovery: 'cache/discovery.json',
  library: 'cache/library',   // what is kept about all titles of the user together; pruneCache leaves it alone
}
const CACHE_CATEGORIES = Object.keys(CACHE_PLACES) as CacheCategory[]
const SHARED_CACHE_FILES = Object.values(CACHE_PLACES).filter((p) => p.endsWith('.json'))

const isFresh = (e: StoredCacheEntry): boolean => Date.now() <= e.fetchedAt + e.ttl
const sizeOf = (e: CacheEntry): number => (e.bytes ??= JSON.stringify(e.data).length)

function cachePath(key: string): string {
  return key.split(':')[1]
}

function cacheKeyToFile(key: string): string {
  const path = cachePath(key)
  const m = path.match(/^\/(movie|tv)\/(\d+)$/)
  if (m) return `cache/detail/${m[1]}-${m[2]}.json`
  const s = path.match(/^\/tv\/(\d+)\/season\/(\d+)$/)
  if (s) return `cache/season/${s[1]}/s${s[2]}.json`
  const p = path.match(/^\/person\/(\d+)$/)
  if (p) return `cache/person/${p[1]}.json`
  if (path.startsWith('/genre/')) return CACHE_PLACES.genre
  if (path.startsWith('/search/')) return CACHE_PLACES.search
  if (path.startsWith('/library/')) return `cache${path}.json`
  return CACHE_PLACES.discovery
}

function cacheCategory(key: string): CacheCategory {
  const file = cacheKeyToFile(key)
  return CACHE_CATEGORIES.find((c) => file.startsWith(CACHE_PLACES[c]))!
}

async function readSharedCache(file: string): Promise<void> {
  try {
    const raw = await window.electron.storage.readFile(file)
    for (const e of Object.values(raw ? JSON.parse(raw) as Record<string, StoredCacheEntry> : {})) {
      if (isFresh(e) && !_cache.has(e.key)) _cache.set(e.key, e)
    }
  } catch { /* unreadable cache: it is fetched again */ }
}

async function writeSharedCache(file: string): Promise<void> {
  const entries: Record<string, StoredCacheEntry> = {}
  for (const { key, data, fetchedAt, ttl } of _cache.values()) {
    if (cacheKeyToFile(key) === file) entries[key] = { key, data, fetchedAt, ttl }
  }
  await window.electron.storage.writeFile(file, JSON.stringify(entries))
}

async function readCacheFile(file: string): Promise<CacheEntry | undefined> {
  try {
    const raw = await window.electron.storage.readFile(file)
    if (!raw) return undefined
    const entry: CacheEntry = { ...(JSON.parse(raw) as StoredCacheEntry), bytes: raw.length }
    if (!isFresh(entry)) return undefined
    // Keep what is in memory: it can only be newer than the file just read.
    if (!_cache.has(entry.key)) _cache.set(entry.key, entry)
    return _cache.get(entry.key)
  } catch {
    return undefined
  }
}

export async function getCache<T>(key: string): Promise<T | null> {
  const file = cacheKeyToFile(key)
  const entry = _cache.get(key) ?? (SHARED_CACHE_FILES.includes(file) ? undefined : await readCacheFile(file))
  // The file may hold the same title fetched with other details, under another key.
  if (!entry || entry.key !== key) return null
  if (!isFresh(entry)) {
    _cache.delete(key)
    return null
  }
  return entry.data as T
}

export function setCache(key: string, data: unknown, ttlMs: number): void {
  if (_deleted) return
  const entry: StoredCacheEntry = { key, data, fetchedAt: Date.now(), ttl: ttlMs }
  const file = cacheKeyToFile(key)
  if (SHARED_CACHE_FILES.includes(file)) {
    _cache.set(key, entry)
    save(file, FLUSH_MAX_MS)
    return
  }
  const text = JSON.stringify(entry)
  _cache.set(key, { ...entry, bytes: text.length })
  window.electron.storage.writeFile(file, text).catch(() => { /* best-effort: it is fetched again */ })
}

let _wholeCache: Promise<void> | null = null

/**
 * Bring the whole cache into memory. Only Settings needs this, to list what is
 * stored; everywhere else an entry is read when it is asked for.
 */
export function loadWholeCache(): Promise<void> {
  const readDir = async (dir: string): Promise<void> => {
    const entries = await window.electron.storage.listDir(dir)
    await Promise.all(entries.map((e) => (e.isDir ? readDir : readCacheFile)(`${dir}/${e.name}`)))
  }
  _wholeCache ??= Promise.all(
    Object.values(CACHE_PLACES).filter((p) => !p.endsWith('.json')).map(readDir)
  ).then(() => undefined)
  return _wholeCache
}

/** Delete cached files too old to be used again. Nothing else ever removes them. */
export async function pruneCache(maxAgeMs: number): Promise<void> {
  await window.electron.storage.pruneCache(maxAgeMs)
}

export async function clearCacheByCategory(category: CacheCategory): Promise<void> {
  for (const key of _cache.keys()) if (cacheCategory(key) === category) _cache.delete(key)
  const place = CACHE_PLACES[category]
  if (place.endsWith('.json')) await window.electron.storage.deleteFile(place)
  else await window.electron.storage.deleteDir(place)
}

export async function clearCache(): Promise<void> {
  await Promise.all(CACHE_CATEGORIES.map(clearCacheByCategory))
}

export async function deleteCacheEntry(key: string): Promise<void> {
  _cache.delete(key)
  const file = cacheKeyToFile(key)
  if (SHARED_CACHE_FILES.includes(file)) save(file)
  else await window.electron.storage.deleteFile(file)
}

// Which part of a title's cache an entry is, if it belongs to that title at all.
function mediaCachePart(key: string, mediaType: 'movie' | 'tv', tmdbId: number): 'detail' | 'seasons' | null {
  const file = cacheKeyToFile(key)
  if (file === `cache/detail/${mediaType}-${tmdbId}.json`) return 'detail'
  if (mediaType === 'tv' && file.startsWith(`cache/season/${tmdbId}/`)) return 'seasons'
  return null
}

export interface MediaCacheUsage {
  count: number
  bytes: number
  /** The title record itself - overview, credits, videos, recommendations. */
  detail: { count: number; bytes: number }
  /** One entry per cached season, each holding that season's episode list. */
  seasons: { count: number; bytes: number }
  /** Most recent fetch across the entries, 0 when nothing is cached. */
  fetchedAt: number
}

// What clearCacheForMedia would remove, for the UI to show before the user
// commits. Only the title's own page asks, and that page has just loaded every
// entry it counts here.
export function getCacheUsageForMedia(mediaType: 'movie' | 'tv', tmdbId: number): MediaCacheUsage {
  const usage: MediaCacheUsage = {
    count: 0, bytes: 0,
    detail: { count: 0, bytes: 0 },
    seasons: { count: 0, bytes: 0 },
    fetchedAt: 0,
  }
  for (const e of _cache.values()) {
    const part = isFresh(e) ? mediaCachePart(e.key, mediaType, tmdbId) : null
    if (!part) continue
    const bytes = sizeOf(e)
    usage[part].count++
    usage[part].bytes += bytes
    usage.count++
    usage.bytes += bytes
    usage.fetchedAt = Math.max(usage.fetchedAt, e.fetchedAt)
  }
  return usage
}

// Drop every cached TMDb response for a single title: its detail entry and, for
// a show, every cached season.
export async function clearCacheForMedia(mediaType: 'movie' | 'tv', tmdbId: number): Promise<void> {
  for (const key of _cache.keys()) if (mediaCachePart(key, mediaType, tmdbId)) _cache.delete(key)
  await window.electron.storage.deleteFile(`cache/detail/${mediaType}-${tmdbId}.json`)
  if (mediaType === 'tv') await window.electron.storage.deleteDir(`cache/season/${tmdbId}`)
}

export interface CacheEntryDetail {
  key: string
  label: string
  sublabel?: string
  bytes: number
  fetchedAt: number
  expiresAt: number
}

function labelForCacheEntry(
  path: string,
  params: Record<string, unknown>,
  data: unknown,
  showNames: Map<string, string>
): { label: string; sublabel?: string } {
  const d = data as Record<string, unknown>
  const page = Number(params.page ?? 1)

  if (path.startsWith('/search/')) {
    const type = path.split('/')[2]
    const typeLabel = type === 'multi' ? 'All' : type === 'movie' ? 'Movies' : type === 'tv' ? 'TV' : 'People'
    return { label: `"${String(params.query ?? '')}"`, sublabel: `${typeLabel}${page > 1 ? `, page ${page}` : ''}` }
  }

  const [, type, id] = path.match(/^\/(movie|tv)\/(\d+)\/recommendations$/) ?? []
  if (id) return { label: 'Recommendations', sublabel: entryOf(_library, type, Number(id))?.title }

  const season = path.match(/^\/tv\/(\d+)\/season\/(\d+)$/)
  if (season) return { label: showNames.get(season[1]) ?? `Show ${season[1]}`, sublabel: `Season ${season[2]}` }

  if (path.startsWith('/movie/')) return { label: String(d.title ?? path), sublabel: 'Movie' }
  if (path.startsWith('/collection/')) return { label: String(d.name ?? path), sublabel: 'Film series' }
  if (path.startsWith('/tv/')) return { label: String(d.name ?? path), sublabel: 'TV Show' }
  if (path.startsWith('tt')) return { label: 'Scores from other sites', sublabel: `IMDb ${path}` }
  if (path.startsWith('/person/')) return { label: String(d.name ?? path), sublabel: 'Person' }
  if (path.startsWith('/genre/')) return { label: path.includes('movie') ? 'Movie Genres' : 'TV Genres' }
  if (path === '/watch/providers/regions') return { label: 'Countries' }
  if (path === '/library/people') return { label: 'Cast and directors', sublabel: 'Of every title you have seen' }
  if (path.startsWith('/watch/')) return { label: 'Streaming Services', sublabel: path.includes('movie') ? 'Movies' : 'TV Shows' }

  if (path.startsWith('/trending/')) {
    const [, , type, period] = path.split('/')
    const typeMap: Record<string, string> = { all: 'All Media', movie: 'Movies', tv: 'TV Shows' }
    return { label: `Trending ${typeMap[type] ?? type}`, sublabel: period === 'day' ? 'Today' : 'This Week' }
  }

  if (path.startsWith('/discover/')) {
    const type = path.includes('movie') ? 'Movies' : 'TV Shows'
    return { label: `Discover ${type}`, sublabel: page > 1 ? `page ${page}` : undefined }
  }

  if (path === '/upcoming') return { label: 'Coming Up', sublabel: `Dates of ${Object.keys(d).length} titles` }

  return { label: path }
}

export function getCacheEntries(category: CacheCategory): CacheEntryDetail[] {
  const showNames = new Map<string, string>()
  for (const e of _cache.values()) {
    const show = cachePath(e.key).match(/^\/tv\/(\d+)$/)
    if (show) showNames.set(show[1], (e.data as { name: string }).name)
  }

  const results: CacheEntryDetail[] = []
  for (const e of _cache.values()) {
    if (!isFresh(e) || cacheCategory(e.key) !== category) continue
    const path = cachePath(e.key)
    let params: Record<string, unknown> = {}
    try { params = JSON.parse(e.key.slice(`tmdb:${path}:`.length)) } catch { /* a key without parameters */ }
    results.push({
      key: e.key,
      ...labelForCacheEntry(path, params, e.data, showNames),
      bytes: sizeOf(e),
      fetchedAt: e.fetchedAt,
      expiresAt: e.fetchedAt + e.ttl,
    })
  }
  return results.sort((a, b) => b.fetchedAt - a.fetchedAt)
}

export interface CacheStats {
  total: number
  totalBytes: number
  byCategory: Record<CacheCategory, { count: number; bytes: number }>
}

export function getCacheStats(): CacheStats {
  const stats: CacheStats = {
    total: 0,
    totalBytes: 0,
    byCategory: Object.fromEntries(CACHE_CATEGORIES.map((c) => [c, { count: 0, bytes: 0 }])) as CacheStats['byCategory'],
  }
  for (const e of _cache.values()) {
    if (!isFresh(e)) continue
    const bytes = sizeOf(e)
    const category = stats.byCategory[cacheCategory(e.key)]
    category.count++
    category.bytes += bytes
    stats.total++
    stats.totalBytes += bytes
  }
  return stats
}
