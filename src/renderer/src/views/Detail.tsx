import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import {
  ArrowLeft, Star, Clock, Calendar, Tv, Bookmark, Plus, Check, Clapperboard,
  ChevronDown, ChevronRight, ChevronUp, History, Trash2, List, Repeat2, X, Ban, Zap,
  Archive, MoreHorizontal, RotateCcw, Undo2, Pencil, DatabaseZap, type LucideIcon
} from 'lucide-react'

import { getMovie, getRegularSeasons, getTV } from '../lib/tmdb'
import { clearCacheForMedia, getCacheUsageForMedia } from '../lib/db'
import { forgetScores } from '../lib/omdb'
import { contentsLabel, mediaIdsOf, ownsPart } from '../lib/collection'
import { useStore } from '../lib/store'
import { keyCrewGroups, type CrewGroup } from '../lib/credits'
import { catalogFromSeasons, type MediaTarget } from '../lib/mediaActions'
import { averageRuntime, isRewatching, playMinutes, showRuntime, watchedOf } from '../lib/mediaStats'
import { isEpisodeRewatch, latestEpisodePlays, playsOf } from '../lib/plays'
import { upcomingRelease } from '../lib/releases'
import {
  cn, backdropUrl, posterUrl, dayKey, episodeLabel, fmtRuntime, fmtDate, fmtBytes, fmtScore, fmtVotes, mediaLabel,
  releaseYear, statusLabel, fmtRating, fmtRelative, effectiveRating, timePattern
} from '../lib/utils'
import { Button } from '../components/ui/button'
import { Badge } from '../components/ui/badge'
import { Skeleton } from '../components/ui/skeleton'
import { Progress } from '../components/ui/progress'
import { RatingInput } from '../components/shared/RatingInput'
import { OtherScores } from '../components/shared/OtherScores'
import { ScrollableRow } from '../components/shared/ScrollableRow'
import { TabButtons } from '../components/shared/TabButtons'
import { CastRow, type CastMember } from '../components/shared/CastRow'
import { ExternalLinks } from '../components/shared/ExternalLinks'
import { AgeRating, ReleaseFacts } from '../components/shared/ReleaseFacts'
import { FilmSeries } from '../components/shared/FilmSeries'
import { EpisodeRatings } from '../components/shared/EpisodeRatings'
import { SpoilerText } from '../components/shared/SpoilerText'
import { MediaCard } from '../components/shared/MediaCard'
import { CollectionForm, FORMAT_LABELS } from '../components/shared/CollectionForm'
import { WhereToWatch } from '../components/shared/WhereToWatch'
import { LogEntryModal } from '../components/shared/LogEntryModal'
import { LogAllDialog } from '../components/shared/LogAllDialog'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { ScrollArea } from '../components/ui/scroll-area'
import { Separator } from '../components/ui/separator'
import { Popover, PopoverContent, PopoverAnchor, PopoverTrigger } from '../components/ui/popover'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '../components/ui/dropdown-menu'
import { DateTimePicker } from '../components/ui/date-time-picker'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Textarea } from '../components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { toast } from 'sonner'
import type {
  TMDbMovie, TMDbTV, TMDbSeason, TMDbEpisode, TMDbSearchResult, MediaType, CollectionEntry,
  EpisodeProgress, RatingSystem, TimeFormat, WatchHistoryEntry
} from '../types'

const epKeyOf = (ep: TMDbEpisode): string => `${ep.season_number}:${ep.episode_number}`

/**
 * Bring a library show's runtimes in line with the episode data just loaded:
 *  - its average (the fallback figure), rewritten only on a >=2 min delta so we don't
 *    churn the library on cosmetic drift;
 *  - the exact runtime of each already-tracked episode, so watch-time stats use real
 *    durations where known. Episodes TMDb still has no runtime for are left untouched
 *    (they keep using the average).
 */
function refreshRuntimes(libId: string, seasons: TMDbSeason[]): void {
  const { library, setLibraryEntry } = useStore.getState()
  const entry = library[libId]
  const average = averageRuntime(seasons)
  if (!entry || average === null) return
  const runtime = entry.runtime == null || Math.abs(entry.runtime - average) >= 2 ? average : entry.runtime
  const measured = seasons.flatMap((s) => s.episodes)
    .filter((ep) => ep.runtime && entry.tvProgress?.[epKeyOf(ep)] && entry.tvProgress[epKeyOf(ep)].runtime !== ep.runtime)
  if (runtime === entry.runtime && measured.length === 0) return
  const tvProgress = measured.length === 0 ? entry.tvProgress : { ...entry.tvProgress }
  for (const ep of measured) tvProgress![epKeyOf(ep)] = { ...tvProgress![epKeyOf(ep)], runtime: ep.runtime }
  void setLibraryEntry({ ...entry, runtime, tvProgress })
}

/**
 * Movies have no regular/guest distinction (guests stays empty). For TV,
 * credits.cast is the main cast of the latest season only, while aggregate_credits
 * has everyone who appeared in any episode. Whoever was in at least half of them is
 * a regular too: a lead who left before the last season is no guest star.
 */
function castOf(movie: TMDbMovie | null, tv: TMDbTV | null): { regulars: CastMember[]; guests: CastMember[] } {
  const main = ((movie ?? tv)?.credits?.cast ?? []).map((c) => ({
    id: c.id, name: c.name, character: c.character, profile_path: c.profile_path,
  }))
  const everyone: CastMember[] = (tv?.aggregate_credits?.cast ?? []).map((c) => ({
    id: c.id, name: c.name, character: c.roles?.[0]?.character ?? '',
    profile_path: c.profile_path, episodeCount: c.total_episode_count,
  }))
  if (everyone.length === 0) return { regulars: main, guests: [] }
  if (main.length === 0) return { regulars: everyone, guests: [] }
  const mainIds = new Set(main.map((c) => c.id))
  const isRegular = (c: CastMember) => mainIds.has(c.id) || c.episodeCount! >= tv!.number_of_episodes / 2
  return {
    regulars: everyone.filter(isRegular),
    guests: everyone
      .filter((c) => !isRegular(c))
      .sort((a, b) => (b.episodeCount ?? 0) - (a.episodeCount ?? 0)),
  }
}

type DetailParams = { type: string; id: string }

export function Detail() {
  const { type, id } = useParams<DetailParams>()
  const navigate = useNavigate()
  const location = useLocation()
  const locationState = location.state as { backLabel?: string; scrollToEpisode?: { season: number; episode: number } } | null
  const rawBack = locationState?.backLabel
  const backLabel = rawBack ? `Back to ${rawBack}` : 'Back'
  const scrollToEpisode = locationState?.scrollToEpisode
  const goingBack = useNavigationType() === 'POP'
  const mediaType = type as MediaType
  const tmdbId = Number(id)
  const libId = `${mediaType}:${tmdbId}`
  // Anime is tracked as its own media type but fetched from the TMDb TV endpoints,
  // so its cache entries live under /tv.
  const cacheType = mediaType === 'movie' ? 'movie' : 'tv'

  const settings = useStore(s => s.settings)
  const entry = useStore(s => s.library[libId])
  const lists = useStore(s => s.lists)
  const collection = useStore(s => s.collection)
  const watchHistory = useStore(s => s.watchHistory)
  const removeHistory = useStore(s => s.removeHistory)
  const toggleWatchlist = useStore(s => s.toggleWatchlist)
  const dropMedia = useStore(s => s.dropMedia)
  const undropMedia = useStore(s => s.undropMedia)
  const logEpisode = useStore(s => s.logEpisode)
  const startRewatch = useStore(s => s.startRewatch)
  const undoRewatch = useStore(s => s.undoRewatch)
  const reconcileMovieLog = useStore(s => s.reconcileMovieLog)
  const setOverallRating = useStore(s => s.setOverallRating)
  const setReview = useStore(s => s.setReview)
  const setSeasonRating = useStore(s => s.setSeasonRating)

  const [movie, setMovie] = useState<TMDbMovie | null>(null)
  const [tv, setTV] = useState<TMDbTV | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [allSeasons, setAllSeasons] = useState<TMDbSeason[]>([])
  const [seasonsState, setSeasonsState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [seasonsTry, setSeasonsTry] = useState(0)
  const [expandedSeasons, setExpandedSeasons] = useState<Set<number>>(new Set())

  // What the log modal is open for: an episode, or the movie when there is no episodeKey.
  const [logging, setLogging] = useState<{
    episodeKey?: string; episodeTitle?: string; firstWatch?: boolean; rewatch: boolean
  } | null>(null)
  // What the collection form is open for: a copy to edit, or a new one with these parts ticked.
  const [collecting, setCollecting] = useState<{ existing?: CollectionEntry; parts?: string[] } | null>(null)
  const [markAllConfirm, setMarkAllConfirm] = useState(false)
  const [dropConfirm, setDropConfirm] = useState(false)
  const [rewatchConfirm, setRewatchConfirm] = useState(false)
  const [rewatchFrom, setRewatchFrom] = useState(() => new Date())
  const [resetCacheConfirm, setResetCacheConfirm] = useState(false)
  const [resettingCache, setResettingCache] = useState(false)
  // Cache size is read off the in-memory map (not reactive), so refresh it
  // whenever the menu opens rather than on every render.
  const [cacheUsage, setCacheUsage] = useState(() => getCacheUsageForMedia(cacheType, tmdbId))
  // Bumped by "Reset Cache" to force the detail fetch to run again.
  const [reloadNonce, setReloadNonce] = useState(0)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [editingPlay, setEditingPlay] = useState<WatchHistoryEntry | null>(null)
  const [removingPlay, setRemovingPlay] = useState<WatchHistoryEntry | null>(null)

  // Cast list view - TV shows split series regulars from guest stars
  const [castTab, setCastTab] = useState<'regulars' | 'guests'>('regulars')

  // Specific plays modal
  const [playsEpisode, setPlaysEpisode] = useState<TMDbEpisode | null>(null)
  const [playsOpen, setPlaysOpen] = useState(false)

  const hasTriggeredScroll = useRef(false)

  useEffect(() => {
    let current = true
    setLoading(true); setError(null); setMovie(null); setTV(null)
    setAllSeasons([]); setSeasonsState('loading'); setCastTab('regulars')
    const load = mediaType === 'movie'
      ? getMovie(tmdbId).then((data) => { if (current) setMovie(data) })
      : getTV(tmdbId).then((data) => { if (current) setTV(data) })
    load
      .catch((e) => { if (current) setError(e.message) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [tmdbId, mediaType, reloadNonce])

  useEffect(() => {
    if (!tv) return
    let current = true
    setSeasonsState('loading')
    getRegularSeasons(tv)
      .then((seasons) => {
        if (!current) return
        setAllSeasons(seasons)
        setExpandedSeasons(new Set(
          settings.seasonDisplay === 'start_collapsed' ? [] : seasons.map((s) => s.season_number)
        ))
        setSeasonsState('ready')
        refreshRuntimes(libId, seasons)
      })
      .catch(() => { if (current) setSeasonsState('failed') })
    return () => { current = false }
  }, [tv, seasonsTry])

  // Scroll to target episode when navigated from "Continue Watching"
  useEffect(() => {
    if (!scrollToEpisode || !settings.autoScrollToNextEpisode || allSeasons.length === 0 || hasTriggeredScroll.current) return
    hasTriggeredScroll.current = true
    const { season, episode } = scrollToEpisode
    setExpandedSeasons(prev => {
      const next = new Set(prev)
      next.add(season)
      return next
    })
    if (goingBack) return   // to where the page was, see Layout
    const epKey = `${season}:${episode}`
    const timer = setTimeout(() => {
      const el = document.querySelector(`[data-ep-key="${epKey}"]`)
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 250)
    return () => clearTimeout(timer)
  }, [allSeasons, scrollToEpisode])

  const backdrop = backdropUrl(movie?.backdrop_path ?? tv?.backdrop_path, 'w1280')
  const poster = posterUrl(movie?.poster_path ?? tv?.poster_path, 'w500')
  const title = movie?.title ?? tv?.name ?? ''
  const tagline = movie?.tagline ?? tv?.tagline
  const overview = movie?.overview ?? tv?.overview ?? ''
  const blurOverview = settings.spoilerProtection.mediaDescriptions && (!entry || entry.status === 'watchlist')
  const voteAvg = movie?.vote_average ?? tv?.vote_average ?? 0
  const genres = movie?.genres ?? tv?.genres ?? []
  const year = releaseYear(movie?.release_date ?? tv?.first_air_date)
  const releaseDate = movie?.release_date ?? tv?.first_air_date
  const runtime = movie?.runtime
  const status = movie?.status ?? tv?.status
  const upcoming = movie && upcomingRelease(movie)

  const externalIds = movie?.external_ids ?? tv?.external_ids
  const imdbId = movie?.imdb_id ?? externalIds?.imdb_id

  // Key crew (director / creator / writers / music / camera). A show has no
  // single director, so its `created_by` fills that slot instead.
  const crewGroups = useMemo(
    () => keyCrewGroups(movie?.credits?.crew ?? tv?.credits?.crew, tv?.created_by),
    [movie, tv]
  )
  const cast = useMemo(() => castOf(movie, tv), [movie, tv])
  const recommendations = useMemo((): TMDbSearchResult[] =>
    (movie?.recommendations?.results ?? tv?.recommendations?.results ?? [])
      .slice(0, 12)
      .map((item) => ({ ...item, media_type: movie ? 'movie' : 'tv' })), [movie, tv])

  // One reference to this title carrying full TMDb metadata, so any action that
  // has to create a library entry starts from complete data. Every media action
  // on this page funnels through a store action using this target.
  const target = useMemo((): MediaTarget => ({
    mediaType,
    tmdbId,
    title: movie?.title ?? tv?.name ?? '',
    posterPath: movie?.poster_path ?? tv?.poster_path ?? null,
    backdropPath: movie?.backdrop_path ?? tv?.backdrop_path,
    releaseYear: releaseYear(movie?.release_date ?? tv?.first_air_date),
    genreIds: (movie?.genres ?? tv?.genres ?? []).map((g) => g.id),
    runtime: movie?.runtime ?? tv?.episode_run_time?.find(r => r > 0) ?? null,
  }), [mediaType, tmdbId, movie, tv])

  const show = useMemo(() => tv && showRuntime(tv, allSeasons, entry?.runtime), [tv, allSeasons, entry?.runtime])
  const copies = useMemo(() => collection.filter((c) => mediaIdsOf(c).includes(libId)), [collection, libId])
  const listedIds = useMemo(() => new Set(lists.flatMap((l) => l.itemIds)), [lists])
  const listCount = lists.filter((l) => !l.rules?.enabled && l.itemIds.includes(libId)).length

  const handleWatchlistToggle = async () => {
    const res = await toggleWatchlist(target)
    toast.success(res === 'removed' ? `${title} removed from watchlist` : `${title} added to watchlist`)
  }

  const handleDrop = async () => {
    await dropMedia(target)
    setDropConfirm(false)
    toast.success(`${title} dropped`)
  }

  const handleUndrop = async () => {
    await undropMedia(target)
    toast.success(`${title} restored`)
  }

  const handleStartRewatch = async () => {
    await startRewatch(target, rewatchFrom.getTime())
    setRewatchConfirm(false)
    toast.success(dayKey(rewatchFrom) === dayKey()
      ? `Rewatching ${title} from the start`
      : `Rewatching ${title} since ${fmtDate(rewatchFrom.getTime())}`)
  }

  const handleUndoRewatch = async () => {
    await undoRewatch(target)
    toast.success(`Stopped rewatching ${title}`)
  }

  const handleResetCache = async () => {
    setResettingCache(true)
    try {
      await clearCacheForMedia(cacheType, tmdbId)
      if (imdbId) await forgetScores(imdbId)
      setResetCacheConfirm(false)
      // Re-run the detail fetch; with the cache gone it goes back out to TMDb.
      // Seasons follow automatically once the fresh show object lands.
      setReloadNonce((n) => n + 1)
      toast.success(`Cache reset for ${title}`)
    } catch {
      toast.error('The cached data could not be deleted')
    } finally {
      setResettingCache(false)
    }
  }

  // An unwatched episode can still be a rewatch - mid-rewatch every marker is
  // cleared while the plays stay in history - so ask rather than assume a first watch.
  const openEpisodeLog = useCallback((ep: TMDbEpisode) => {
    const episodeKey = epKeyOf(ep)
    const { library, watchHistory: history } = useStore.getState()
    const progress = library[libId]?.tvProgress
    setLogging({
      episodeKey,
      episodeTitle: `${episodeLabel(episodeKey)}: ${ep.name}`,
      firstWatch: !progress?.[episodeKey]?.watchedAt,
      rewatch: isEpisodeRewatch(history, libId, episodeKey, progress),
    })
  }, [libId])

  const openEpisodePlays = useCallback((ep: TMDbEpisode) => {
    setPlaysEpisode(ep)
    setPlaysOpen(true)
  }, [])

  // Called once the log modal has saved a play. A first watch of an episode sets its
  // marker and recomputes the show's status; the loaded seasons are passed as the
  // catalogue so completion is detected without a refetch. A movie's status follows the
  // watchlist rule. Another play of a watched episode changes nothing else.
  const handlePlaySaved = async (play: WatchHistoryEntry) => {
    if (movie) await reconcileMovieLog(target, play)
    else if (logging?.firstWatch) await logEpisode(target, play, catalogFromSeasons(allSeasons))
  }

  const handleRemovePlay = async (play: WatchHistoryEntry) => {
    await removeHistory(play.id)
    toast.success('Play removed')
  }

  if (loading) return <DetailSkeleton />
  if (error) return (
    <div className="flex flex-col items-center justify-center h-full gap-4">
      <p className="text-muted-foreground">{error}</p>
      <div className="flex gap-2">
        <Button onClick={() => navigate(-1)} variant="outline"><ArrowLeft className="h-4 w-4 mr-2" /> Go Back</Button>
        <Button onClick={() => setReloadNonce((n) => n + 1)}>Try Again</Button>
      </div>
    </div>
  )

  const voteCount = movie?.vote_count ?? tv?.vote_count ?? 0
  const mediaHistory = playsOf(watchHistory, libId)   // newest first
  const watched = show ? watchedOf(entry, show) : { minutes: 0, episodes: 0 }
  const totalEps = show?.episodes ?? 0
  const totalRuntime = show?.minutes ?? 0
  const progressPct = totalEps > 0 ? Math.round((watched.episodes / totalEps) * 100) : 0
  // Total time invested, counting every logged play (so rewatches add up).
  const totalTimeInvested = mediaHistory.reduce((sum, h) => sum + playMinutes(entry, h.episodeKey), 0)
  const rewatchPlays = mediaHistory.filter(h => h.isRewatch).length
  const alreadyRewatched = latestEpisodePlays(watchHistory, libId, rewatchFrom.getTime()).size
  const episodePlays = playsEpisode ? playsOf(watchHistory, `${libId}::${epKeyOf(playsEpisode)}`) : []

  return (
    // Keyed: a title still in memory would otherwise open as far down as the last one was scrolled.
    <ScrollArea key={(movie ?? tv)?.id} className="h-full">
      <div className="view-container min-w-0">
        {/* Hero */}
        <div className="relative h-72 overflow-hidden w-full">
          <div
            className="absolute inset-0 bg-secondary bg-cover bg-top"
            style={backdrop ? { backgroundImage: `url(${backdrop})` } : undefined}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/50 to-transparent" />
          <Button
            variant="ghost"
            size="sm"
            className="absolute top-4 left-4 bg-black/40 backdrop-blur-sm hover:bg-black/60 text-white hover:text-white"
            onClick={() => navigate(-1)}
          >
            <ArrowLeft className="h-4 w-4 mr-1" /> {backLabel}
          </Button>
        </div>

        {/* Content */}
        <div className="px-4 sm:px-6 pb-10 -mt-28 relative min-w-0">
          <div className="flex gap-4 sm:gap-6 min-w-0">
            {/* Poster */}
            <div className="flex-shrink-0 hidden sm:block">
              {poster ? (
                <img src={poster} alt={title} className="w-36 rounded-xl shadow-2xl ring-2 ring-border" />
              ) : (
                <div className="w-36 h-52 rounded-xl bg-secondary ring-2 ring-border flex items-center justify-center text-muted-foreground text-xs text-center p-2">{title}</div>
              )}
            </div>

            {/* Info */}
            <div className="flex-1 pt-28 sm:pt-0 min-w-0">
              <div className="flex flex-wrap gap-2 mb-2">
                <Badge variant="secondary">{mediaLabel(mediaType)}</Badge>
                {status && <Badge variant="outline" className="bg-muted/50">{status}</Badge>}
              </div>
              <h1 className="font-serif text-2xl sm:text-3xl font-normal text-foreground break-words">{title}</h1>
              {tagline && (
                <p className="mt-1 text-sm italic text-muted-foreground break-words">
                  <SpoilerText blur={blurOverview}>{tagline}</SpoilerText>
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3 mt-2 text-sm text-muted-foreground">
                <AgeRating rating={(movie ?? tv)?.age_rating} />
                {year && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex items-center gap-1 cursor-default"><Calendar className="h-3.5 w-3.5" />{year}</span>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      <p className="text-xs">{movie ? 'Released' : 'First aired'} {fmtDate(releaseDate, 'MMMM d, yyyy')}</p>
                    </TooltipContent>
                  </Tooltip>
                )}
                {!!runtime && <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{fmtRuntime(runtime)}</span>}
                {voteAvg > 0 && (
                  <CommunityScore score={voteAvg} votes={voteCount} starClassName="h-3.5 w-3.5 fill-warning text-warning" />
                )}
                <OtherScores imdbId={imdbId} film={!!movie} />
                {tv && (
                  <span className="flex items-center gap-1">
                    <Tv className="h-3.5 w-3.5" />
                    {tv.number_of_seasons}S / {tv.number_of_episodes}E
                  </span>
                )}
                {tv && totalRuntime > 0 && (
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {fmtRuntime(totalRuntime)}
                  </span>
                )}
                {/* Crew rides along in this already-wrapping row so it costs no
                    vertical space; the chip names whoever led the title and opens
                    the rest on click. */}
                {crewGroups.length > 0 && (
                  <CrewCredits
                    groups={crewGroups}
                    onSelect={(personId) => navigate(`/person/${personId}`, { state: { backLabel: title } })}
                  />
                )}
              </div>
              <ExternalLinks
                path={`${cacheType}/${tmdbId}`}
                homepage={movie?.homepage ?? tv?.homepage}
                imdbId={imdbId}
                ids={externalIds}
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {genres.map((g) => <Badge key={g.id} variant="outline" className="text-xs">{g.name}</Badge>)}
              </div>
              <ReleaseFacts movie={movie} tv={tv} />
              {/* Overview */}
              <div className="mt-4">
                <SpoilerText
                  blur={blurOverview}
                  className="text-sm text-muted-foreground leading-relaxed break-words"
                >
                  {overview || 'No overview available.'}
                </SpoilerText>
              </div>
            </div>
          </div>

          <WhereToWatch watch={(movie ?? tv)?.watch} releaseDate={releaseDate} />

          {/* Tracking - flows straight under the top section: no card, no heading */}
          <div className="mt-6 space-y-3">
            {entry && (
              <div className="flex items-center gap-3 flex-wrap">
                <Badge variant={entry.status === 'watched' ? 'success' : entry.status === 'in_progress' ? 'warning' : 'secondary'}>
                  {statusLabel(entry.status)}
                </Badge>
                <RatingInput
                  value={entry.userRating}
                  onChange={async (v) => { await setOverallRating(target, v) }}
                  system={settings.ratingSystem}
                  size="sm"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={entry?.status === 'watchlist' ? 'teal' : 'outline'}
                onClick={handleWatchlistToggle}
                className="gap-1.5"
              >
                <Bookmark className="h-3.5 w-3.5" />
                {entry?.status === 'watchlist' ? 'In Watchlist' : 'Add to Watchlist'}
              </Button>

              {/* Add to list */}
              <ListPicker itemId={libId} target={target} align="start">
                <Button size="sm" variant="outline" className="gap-1.5">
                  <List className="h-3.5 w-3.5" />
                  Add to List
                  {listCount > 0 && (
                    <span className="ml-0.5 text-[10px] bg-primary/20 text-primary rounded-full px-1.5">{listCount}</span>
                  )}
                </Button>
              </ListPicker>

              {copies.length === 0 ? (
                <Button size="sm" variant="outline" onClick={() => setCollecting({})} className="gap-1.5">
                  <Archive className="h-3.5 w-3.5" />
                  Add to Collection
                </Button>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="gap-1.5">
                      <Archive className="h-3.5 w-3.5 text-warning" />
                      In Collection
                      {copies.length > 1 && (
                        <span className="ml-0.5 text-[10px] bg-primary/20 text-primary rounded-full px-1.5">{copies.length}</span>
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-64">
                    {copies.map((copy) => (
                      <DropdownMenuItem key={copy.id} onClick={() => setCollecting({ existing: copy })}>
                        <Pencil className="h-3.5 w-3.5" />
                        <span className="flex-shrink-0">{FORMAT_LABELS[copy.format]}</span>
                        <span className="text-xs text-muted-foreground truncate">{contentsLabel(copy) || (tv && 'Entire show')}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setCollecting({})}>
                      <Plus className="h-3.5 w-3.5" />
                      Add Another Copy
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              {entry?.status === 'dropped' && (
                <Button size="sm" variant="outline" onClick={handleUndrop} className="gap-1.5">
                  <Undo2 className="h-3.5 w-3.5" />
                  Undo Drop
                </Button>
              )}

              {!tv && (
                <Button size="sm" onClick={() => setLogging({ rewatch: mediaHistory.length > 0 })} className="gap-1.5">
                  <Plus className="h-3.5 w-3.5" />
                  Log Watch
                </Button>
              )}

              <DropdownMenu onOpenChange={(open) => { if (open) setCacheUsage(getCacheUsageForMedia(cacheType, tmdbId)) }}>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <MoreHorizontal className="h-3.5 w-3.5" />
                    More
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  {tv && (
                    <>
                      <DropdownMenuItem onClick={() => setMarkAllConfirm(true)} disabled={seasonsState !== 'ready'}>
                        <Plus className="h-3.5 w-3.5" />
                        Log All Episodes
                      </DropdownMenuItem>
                      {isRewatching(entry) ? (
                        <DropdownMenuItem onClick={handleUndoRewatch}>
                          <RotateCcw className="h-3.5 w-3.5" />
                          Undo Rewatch
                        </DropdownMenuItem>
                      ) : (entry?.status === 'watched' || entry?.status === 'in_progress') && (
                        <DropdownMenuItem onClick={() => { setRewatchFrom(new Date()); setRewatchConfirm(true) }}>
                          <Repeat2 className="h-3.5 w-3.5" />
                          Rewatch
                        </DropdownMenuItem>
                      )}
                      {entry?.status === 'in_progress' && (
                        <DropdownMenuItem
                          onClick={() => setDropConfirm(true)}
                          className="text-destructive focus:text-destructive"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Drop Show
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem
                    onClick={() => setResetCacheConfirm(true)}
                    className="items-start text-destructive focus:text-destructive"
                  >
                    <DatabaseZap className="h-3.5 w-3.5 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-medium">Reset Cache</p>
                      <p className="text-xs text-destructive/70 mt-0.5 tabular-nums">{fmtBytes(cacheUsage.bytes)}</p>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {upcoming && (
                <p className="w-full text-xs text-warning mt-1">
                  {upcoming}. You can still log it in advance.
                </p>
              )}
            </div>

            {tv && totalEps > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Progress</span>
                  <span>{watched.episodes} / {totalEps} episodes ({progressPct}%)</span>
                </div>
                <Progress value={progressPct} />
                {(watched.minutes > 0 || totalTimeInvested > 0) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground/85 pt-1">
                    {watched.minutes > 0 && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex items-center gap-1 cursor-default">
                            <Clock className="h-3 w-3" />
                            <span className="tabular-nums">{fmtRuntime(watched.minutes)} watched</span>
                            {totalRuntime > 0 && (
                              <span className="text-muted-foreground/60">/ {fmtRuntime(totalRuntime)}</span>
                            )}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="text-xs">
                          Runtime of unique episodes you&apos;ve watched
                        </TooltipContent>
                      </Tooltip>
                    )}
                    {totalTimeInvested > watched.minutes && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex items-center gap-1 cursor-default">
                            <Repeat2 className="h-3 w-3" />
                            <span className="tabular-nums">{fmtRuntime(totalTimeInvested)} total</span>
                            {rewatchPlays > 0 && (
                              <span className="text-muted-foreground/60">({rewatchPlays} rewatch{rewatchPlays === 1 ? '' : 'es'})</span>
                            )}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="text-xs">
                          Time invested across every logged play
                        </TooltipContent>
                      </Tooltip>
                    )}
                    {watched.minutes > 0 && watched.minutes < totalRuntime && (
                      <span className="text-muted-foreground/70">{fmtRuntime(totalRuntime - watched.minutes)} remaining</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Note */}
            <div className="space-y-1.5">
              <label htmlFor="title-note" className="text-xs font-medium text-muted-foreground">Note</label>
              {/* Keyed per title so a pending draft can never land on the entry
                  we navigate to next - the remount flushes it to the old one. */}
              <NoteField
                key={libId}
                value={entry?.review ?? ''}
                onCommit={(note) => { void setReview(target, note) }}
              />
            </div>
          </div>

          {/* Watch history - only shown after at least one play */}
          {mediaHistory.length > 0 && (
            <div className="mt-3 rounded-xl border border-border/50 bg-card overflow-hidden">
              <button
                onClick={() => setHistoryOpen(!historyOpen)}
                aria-expanded={historyOpen}
                className="flex items-center gap-2 w-full text-left px-4 py-3.5 text-sm font-semibold hover:bg-secondary/30 transition-colors cursor-pointer"
              >
                <History className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                <span>Watch History</span>
                <span className="text-xs text-muted-foreground font-normal ml-1">
                  ({mediaHistory.length} {mediaHistory.length === 1 ? 'play' : 'plays'})
                </span>
                <span className="flex-1" />
                {historyOpen
                  ? <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                  : <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />}
              </button>
              {historyOpen && (
                <div className="px-4 pb-4 space-y-2 border-t border-border/30 pt-3">
                  {mediaHistory.map((h) => (
                    <HistoryRow
                      key={h.id}
                      entry={h}
                      title={title}
                      ratingSystem={settings.ratingSystem}
                      timeFormat={settings.timeFormat}
                      displayRating={effectiveRating(entry, h.episodeKey)}
                      onEdit={() => setEditingPlay(h)}
                      onDelete={() => setRemovingPlay(h)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Cast */}
          {cast.regulars.length + cast.guests.length > 0 && (
            <section className="mt-8">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h2 className="font-semibold text-sm">Cast</h2>
                {cast.guests.length > 0 && (
                  <TabButtons
                    small
                    options={[
                      { value: 'regulars', label: 'Regulars', count: cast.regulars.length },
                      { value: 'guests', label: 'Guest Stars', count: cast.guests.length },
                    ]}
                    value={castTab}
                    onChange={setCastTab}
                  />
                )}
              </div>
              <CastRow
                key={castTab}
                members={cast[castTab]}
                titleId={libId}
                blurEpisodeCounts={settings.spoilerProtection.actorEpisodeCounts}
                onSelect={(personId) => navigate(`/person/${personId}`, { state: { backLabel: title } })}
              />
            </section>
          )}

          {/* TV: All seasons + episodes */}
          {tv && (
            <section className="mt-8">
              <div className="flex flex-wrap items-center gap-x-2 mb-4">
                <h2 className="font-semibold text-sm">Episodes</h2>
                <EpisodeRatings seasons={allSeasons} progress={entry?.tvProgress} />
              </div>

              {seasonsState === 'loading' ? (
                <div className="space-y-2">
                  {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24 rounded-lg" />)}
                </div>
              ) : seasonsState === 'failed' ? (
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  The episodes could not be loaded.
                  <Button size="sm" variant="outline" onClick={() => setSeasonsTry((n) => n + 1)}>Try Again</Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {allSeasons.map((season) => {
                    const isExpanded = expandedSeasons.has(season.season_number)
                    const toggleExpand = () => setExpandedSeasons((prev) => {
                      const next = new Set(prev)
                      next.has(season.season_number) ? next.delete(season.season_number) : next.add(season.season_number)
                      return next
                    })

                    const watchedEpisodes = season.episodes.filter((ep) => entry?.tvProgress?.[epKeyOf(ep)]?.watchedAt)
                    const watchedInSeason = watchedEpisodes.length
                    // Two half-season volumes make a whole one too.
                    const seasonOwned = ownsPart(copies, String(season.season_number))
                      || (season.episodes.length > 0 && season.episodes.every((ep) => ownsPart(copies, epKeyOf(ep))))
                    const minutesOf = (episodes: TMDbEpisode[]) =>
                      episodes.reduce((sum, ep) => sum + (show?.epRuntime.get(epKeyOf(ep)) ?? 0), 0)
                    const seasonRuntime = minutesOf(season.episodes)
                    const seasonWatchedRuntime = minutesOf(watchedEpisodes)

                    // Air span from the first to the last episode that has aired.
                    const airDates = season.episodes
                      .map((ep) => ep.air_date)
                      .filter((d): d is string => !!d)
                      .sort()
                    let airRangeLabel = ''
                    if (airDates.length > 0) {
                      const first = fmtDate(airDates[0], 'MMM yyyy')
                      const last = fmtDate(airDates[airDates.length - 1], 'MMM yyyy')
                      airRangeLabel = first === last ? first : `${first} to ${last}`
                    }

                    // Average TMDb community score across rated episodes.
                    const ratedEps = season.episodes.filter((ep) => ep.vote_average > 0)
                    const avgScore = ratedEps.length
                      ? ratedEps.reduce((sum, ep) => sum + ep.vote_average, 0) / ratedEps.length
                      : 0
                    const seasonVoteCount = ratedEps.reduce((sum, ep) => sum + (ep.vote_count ?? 0), 0)

                    // Blur the season description per spoiler settings, revealing once the
                    // user has watched enough of the season (their chosen threshold).
                    const seasonFullyWatched = season.episodes.length > 0 && watchedInSeason === season.episodes.length
                    const seasonDescRevealed = settings.spoilerProtection.seasonDescriptionRevealAt === 'completed'
                      ? seasonFullyWatched
                      : watchedInSeason >= 1
                    const blurSeasonOverview = settings.spoilerProtection.seasonDescriptions && !seasonDescRevealed

                    return (
                      <div key={season.season_number}>
                        <div className="mb-3">
                          <div
                            className="flex items-center gap-3 cursor-pointer select-none"
                            onClick={toggleExpand}
                          >
                            <h3 className="font-medium text-sm">
                              {/* A click on it reaches the row, which toggles the season. */}
                              <button aria-expanded={isExpanded} className="flex items-center gap-3 cursor-pointer">
                                {isExpanded
                                  ? <ChevronDown className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                                  : <ChevronRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                                }
                                Season {season.season_number}
                              </button>
                            </h3>
                            {entry && isExpanded && (
                              <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                                <span className="text-xs text-muted-foreground">Rating:</span>
                                <RatingInput
                                  value={entry.seasonRatings?.[season.season_number] ?? null}
                                  onChange={async (v) => { await setSeasonRating(target, season.season_number, v) }}
                                  system={settings.ratingSystem}
                                  size="sm"
                                />
                              </div>
                            )}
                            {entry && !isExpanded && (entry.seasonRatings?.[season.season_number] ?? null) != null && (
                              <span className="flex items-center gap-1 text-xs text-warning font-medium flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                                <Star className="h-3 w-3 fill-warning" />
                                {fmtRating(entry.seasonRatings![season.season_number], settings.ratingSystem)}
                              </span>
                            )}
                            <Separator className="flex-1" />
                            <div className="flex items-center gap-2 flex-shrink-0 text-xs text-muted-foreground">
                              {!settings.showSeasonMetadata && (
                                <span>{season.episodes.length} episodes</span>
                              )}
                              {watchedInSeason > 0 && (
                                <span className="flex items-center gap-1 text-primary font-medium">
                                  <Check className="h-3 w-3" />
                                  {watchedInSeason}/{season.episodes.length}
                                </span>
                              )}
                              <button
                                onClick={(e) => { e.stopPropagation(); setCollecting({ parts: [String(season.season_number)] }) }}
                                className={cn('p-1 rounded hover:bg-secondary transition-colors cursor-pointer', seasonOwned ? 'text-warning' : 'hover:text-foreground')}
                                aria-label={seasonOwned
                                  ? `Season ${season.season_number} is in your collection, add another copy`
                                  : `Add season ${season.season_number} to collection`}
                                title={seasonOwned ? 'In collection (click to add another copy)' : 'Add to collection'}
                              >
                                <Archive className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Season metadata: counts, runtime, air span, score */}
                          {settings.showSeasonMetadata && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 ml-7 text-[11px] text-muted-foreground">
                              <span>{season.episodes.length} episode{season.episodes.length !== 1 ? 's' : ''}</span>
                              {seasonRuntime > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  <span className="tabular-nums">{fmtRuntime(seasonRuntime)}</span>
                                </span>
                              )}
                              {watchedInSeason > 0 && seasonWatchedRuntime > 0 && (
                                <span className="text-primary/80 tabular-nums">
                                  {fmtRuntime(seasonWatchedRuntime)} watched
                                </span>
                              )}
                              {airRangeLabel && (
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="h-3 w-3" />
                                  {airRangeLabel}
                                </span>
                              )}
                              {avgScore > 0 && (
                                <CommunityScore
                                  score={avgScore}
                                  votes={seasonVoteCount}
                                  label="Average TMDb episode rating"
                                  detail={` across ${ratedEps.length} rated episode${ratedEps.length !== 1 ? 's' : ''}`}
                                />
                              )}
                            </div>
                          )}
                        </div>

                        {isExpanded && (
                          <div className="space-y-1.5">
                            {settings.showSeasonOverview && season.overview && (
                              <div className="rounded-lg border border-border/50 bg-secondary/30 p-3 mb-2.5">
                                <SpoilerText blur={blurSeasonOverview} className="text-xs text-muted-foreground leading-relaxed break-words block">
                                  {season.overview}
                                </SpoilerText>
                              </div>
                            )}
                            {season.episodes.map((ep) => {
                              const itemId = `${libId}::${epKeyOf(ep)}`
                              return (
                                <EpisodeRow
                                  key={ep.id}
                                  ep={ep}
                                  target={target}
                                  progress={entry?.tvProgress?.[epKeyOf(ep)]}
                                  inLibrary={!!entry}
                                  playsCount={playsOf(watchHistory, itemId).length}
                                  listed={listedIds.has(itemId)}
                                  owned={ownsPart(copies, epKeyOf(ep))}
                                  onLog={openEpisodeLog}
                                  onViewPlays={openEpisodePlays}
                                />
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )}

          {movie?.belongs_to_collection && <FilmSeries movie={movie} series={movie.belongs_to_collection} />}

          {/* Recommendations */}
          {recommendations.length > 0 && (
            <section className="mt-8">
              <h2 className="font-semibold text-sm mb-3">You May Also Like</h2>
              <ScrollableRow>
                {recommendations.map((item) => (
                  <MediaCard key={item.id} item={item} backLabel={title} width={144} />
                ))}
              </ScrollableRow>
            </section>
          )}
        </div>
      </div>

      {/* Log watch modal */}
      {logging && (
        <LogEntryModal
          open
          onClose={() => setLogging(null)}
          mediaId={libId}
          mediaTitle={title}
          episodeKey={logging.episodeKey}
          episodeTitle={logging.episodeTitle}
          defaultRewatch={logging.rewatch}
          onSaved={handlePlaySaved}
        />
      )}

      {/* Edit an existing play from the watch history */}
      {editingPlay && (
        <LogEntryModal
          open
          onClose={() => setEditingPlay(null)}
          mediaId={editingPlay.mediaId}
          mediaTitle={title}
          episodeKey={editingPlay.episodeKey}
          episodeTitle={editingPlay.episodeTitle}
          existingEntry={editingPlay}
        />
      )}

      {removingPlay && (
        <ConfirmDialog
          open
          title="Remove this play?"
          action="Remove"
          destructive
          onConfirm={() => { setRemovingPlay(null); void handleRemovePlay(removingPlay) }}
          onClose={() => setRemovingPlay(null)}
        >
          This play of <span className="font-medium text-foreground">{removingPlay.episodeTitle ?? title}</span> will be permanently removed from your watch history.
        </ConfirmDialog>
      )}

      <ConfirmDialog
        open={dropConfirm}
        title={`Drop ${title}?`}
        action="Drop Show"
        destructive
        onConfirm={handleDrop}
        onClose={() => setDropConfirm(false)}
      >
        This will mark the show as dropped and remove it from Up Next. Your episode progress and watch log entries will be kept.
      </ConfirmDialog>

      <ConfirmDialog
        open={rewatchConfirm}
        title={`Rewatch ${title}?`}
        action="Start Rewatch"
        onConfirm={handleStartRewatch}
        onClose={() => setRewatchConfirm(false)}
      >
        <p>
          This resets all episode progress so you can watch {title} again from the start. Your watch history ({mediaHistory.length} {mediaHistory.length === 1 ? 'play' : 'plays'}), ratings, and total watch time are kept.
        </p>
        <div className="space-y-1.5">
          <Label>Rewatch started</Label>
          <DateTimePicker value={rewatchFrom} onChange={setRewatchFrom} className="text-foreground" />
          {alreadyRewatched > 0 && (
            <p className="text-xs">
              {alreadyRewatched} episode{alreadyRewatched !== 1 ? 's' : ''} logged since then will count as already rewatched.
            </p>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={resetCacheConfirm}
        title={`Reset cache for ${title}?`}
        action="Reset Cache"
        destructive
        busy={resettingCache}
        className="max-w-md"
        onConfirm={handleResetCache}
        onClose={() => setResetCacheConfirm(false)}
      >
        <p>
          Cinemate keeps a local copy of everything TMDb returns for a title so pages open instantly and repeat visits do not spend API requests. Resetting deletes that copy and fetches it again right away.
        </p>

        {cacheUsage.count === 0 ? (
          <p>Nothing is cached for {title} at the moment, so there is nothing to delete.</p>
        ) : (
          <div className="rounded-lg border border-border/50 bg-secondary/30 divide-y divide-border/50">
            {cacheUsage.detail.count > 0 && (
              <CachePart icon={Clapperboard} label={tv ? 'Show details' : 'Movie details'} bytes={cacheUsage.detail.bytes}>
                Overview, {tv ? 'first air date, status, network' : 'release date, runtime, budget'}, genres, poster and backdrop paths, TMDb rating, cast and crew, trailers, recommended titles, and external links{tv ? ', plus the season list' : ''}.
              </CachePart>
            )}
            {cacheUsage.seasons.count > 0 && (
              <CachePart icon={Tv} label={`${cacheUsage.seasons.count} cached ${cacheUsage.seasons.count === 1 ? 'season' : 'seasons'}`} bytes={cacheUsage.seasons.bytes}>
                Per episode: title, number, overview, air date, runtime, still image and TMDb rating. This is what the episode list and your progress totals are drawn from.
              </CachePart>
            )}
            <div className="flex items-baseline justify-between gap-3 px-3 py-2 text-xs">
              <span>
                {cacheUsage.count} {cacheUsage.count === 1 ? 'entry' : 'entries'}
                {cacheUsage.fetchedAt > 0 && `, newest fetched ${fmtRelative(cacheUsage.fetchedAt)}`}
              </span>
              <span className="font-medium text-foreground tabular-nums flex-shrink-0">{fmtBytes(cacheUsage.bytes)}</span>
            </div>
          </div>
        )}

        <p>
          None of your own data is touched: your library entry, ratings, review, watch history and list membership all live separately and are kept.
        </p>
      </ConfirmDialog>

      {collecting && (
        <Dialog open onOpenChange={(v) => { if (!v) setCollecting(null) }}>
          <DialogContent className="max-w-md" aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}>
            <DialogHeader>
              <DialogTitle>{collecting.existing ? 'Edit Item' : 'Add to Collection'}</DialogTitle>
            </DialogHeader>
            <CollectionForm
              existing={collecting.existing}
              initial={{ mediaId: libId, title, posterPath: target.posterPath, mediaType, parts: collecting.parts }}
              onClose={() => setCollecting(null)}
              onSaved={() => setCollecting(null)}
            />
          </DialogContent>
        </Dialog>
      )}

      {markAllConfirm && <LogAllDialog target={target} seasons={allSeasons} onClose={() => setMarkAllConfirm(false)} />}

      {/* Specific plays for an episode */}
      <Dialog open={playsOpen} onOpenChange={setPlaysOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Plays for {playsEpisode && `${episodeLabel(epKeyOf(playsEpisode))}: ${playsEpisode.name}`}</DialogTitle>
            {episodePlays.length > 0 && (
              <p className="text-xs text-muted-foreground mt-0.5">
                {episodePlays.length} {episodePlays.length === 1 ? 'play' : 'plays'} recorded
              </p>
            )}
          </DialogHeader>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto py-1 pr-1">
            {episodePlays.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">No plays recorded.</p>
            ) : (
              episodePlays.map((h, idx) => (
                <SpecificPlayRow
                  key={h.id}
                  play={h}
                  index={idx + 1}
                  total={episodePlays.length}
                  ratingSystem={settings.ratingSystem}
                  timeFormat={settings.timeFormat}
                  episodeRating={effectiveRating(entry, h.episodeKey)}
                  onRemove={() => {
                    void handleRemovePlay(h)
                    if (episodePlays.length <= 1) setPlaysOpen(false)
                  }}
                />
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </ScrollArea>
  )
}

/** One row of the "what is cached" table in the reset dialog. */
function CachePart({ icon: Icon, label, bytes, children }: {
  icon: LucideIcon
  label: string
  bytes: number
  children: React.ReactNode
}) {
  return (
    <div className="flex items-start gap-2.5 p-3">
      <Icon className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium text-foreground">{label}</p>
          <span className="text-xs tabular-nums flex-shrink-0">{fmtBytes(bytes)}</span>
        </div>
        <p className="text-xs mt-0.5">{children}</p>
      </div>
    </div>
  )
}

/**
 * Crew as a single chip in the title's metadata row, opening the full list on
 * click. The top of a detail page is the most contested vertical space on the
 * screen, so nothing here is allowed its own line: the chip names whoever led the
 * title (its director, or a show's creator) and everything else lives in the
 * popover. Every name navigates to that person's page, so a director's other work
 * - directing included, not just acting - is one click from any title they made.
 */
function CrewCredits({ groups, onSelect }: { groups: CrewGroup[]; onSelect: (personId: number) => void }) {
  const [open, setOpen] = useState(false)
  const lead = groups[0]
  const leadNames = lead.people.map((p) => p.name).join(', ')
  const others = groups.length - 1

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="flex items-center gap-1 min-w-0 hover:text-foreground transition-colors cursor-pointer"
          aria-label={`Crew: ${lead.label} ${leadNames}`}
        >
          <Clapperboard className="h-3.5 w-3.5 flex-shrink-0" />
          <span className="truncate max-w-[13rem]">{leadNames}</span>
          {others > 0 && <span className="text-muted-foreground/60 flex-shrink-0">+{others}</span>}
          <ChevronDown className="h-3 w-3 flex-shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3" align="start">
        <dl className="space-y-2">
          {groups.map((group) => (
            <div key={group.label}>
              <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
                {group.label}
              </dt>
              <dd className="text-xs leading-snug break-words">
                {group.people.map((person, i) => (
                  <React.Fragment key={person.id}>
                    {i > 0 && <span className="text-muted-foreground/60">, </span>}
                    <button
                      onClick={() => { setOpen(false); onSelect(person.id) }}
                      className="text-left text-foreground hover:text-primary hover:underline cursor-pointer"
                    >
                      {person.name}
                    </button>
                  </React.Fragment>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}

// How long typing has to pause before a note is written to the library.
const NOTE_COMMIT_MS = 500

/**
 * Queue work to run only once the browser has painted. A note save is genuinely
 * expensive - it has to recompute rule-driven lists, which can key off the
 * review text (`hasReview`) - and running it straight out of a blur handler puts
 * that work in the same frame as the focus ring being removed, so the ring
 * visibly hangs around until the save finishes. rAF fires before the frame's
 * paint, so the inner timeout is the first slot after it.
 */
function afterPaint(fn: () => void): void {
  let done = false
  const run = (): void => {
    if (done) return
    done = true
    fn()
  }
  requestAnimationFrame(() => { setTimeout(run, 0) })
  // rAF is frozen while the window is hidden or minimised, so back it with a
  // deadline - otherwise a note saved just as the window goes away would sit
  // unwritten until it comes back. Well past a frame, so rAF normally wins.
  setTimeout(run, 100)
}

/**
 * Note editor backed by a local draft. Writing on every keystroke ran the whole
 * library write path per character - state clone, disk flush, runtime-stat
 * refresh and an auto-list recompute over the entire library - and re-rendered
 * this page each time, so typing lagged badly. Keeping the draft here means a
 * keystroke only re-renders the textarea; the note is persisted once typing
 * pauses, plus on blur and on unmount so nothing is lost mid-edit. Every save is
 * handed to `afterPaint` so it never delays the frame that triggered it.
 */
function NoteField({ value, onCommit }: { value: string; onCommit: (note: string) => void }) {
  const [draft, setDraft] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Last rendered props/draft, so a debounced or unmount flush never fires a
  // stale value.
  const latest = useRef({ draft, value, onCommit })
  useEffect(() => { latest.current = { draft, value, onCommit } })
  // Text most recently handed to onCommit. Checked alongside `value` because a
  // queued save hasn't reached the store yet, so a blur landing in that gap
  // would otherwise run the same expensive write a second time.
  const sent = useRef(value)

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const { draft: d, value: v, onCommit: commit } = latest.current
    if (d === v || d === sent.current) return
    sent.current = d
    afterPaint(() => commit(d))
  }, [])

  // Pick up edits made elsewhere (the edit sheet, an import) without ever
  // clobbering a draft the user is still typing.
  useEffect(() => {
    if (timer.current) return
    setDraft(value)
  }, [value])

  // Covers navigating away, or switching titles, mid-edit.
  useEffect(() => flush, [flush])

  return (
    <Textarea
      id="title-note"
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(flush, NOTE_COMMIT_MS)
      }}
      onBlur={flush}
      placeholder="Add a personal note..."
      className="min-h-[60px] text-xs"
      rows={2}
    />
  )
}

/**
 * TMDb's score of a title, a season or an episode. Blurred when ratings are spoilers;
 * the tooltip then leaves the number out too.
 */
function CommunityScore({ score, votes, label = 'TMDb community rating', detail = '', starClassName = 'h-3 w-3 fill-warning text-warning' }: {
  score: number
  votes?: number
  label?: string
  detail?: string
  starClassName?: string
}) {
  const { ratingSystem, spoilerProtection } = useStore(s => s.settings)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 cursor-default">
          <Star className={starClassName} />
          <SpoilerText blur={spoilerProtection.ratings}>{fmtScore(score, ratingSystem)}</SpoilerText>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="space-y-1">
        <p className="font-medium text-xs">{label}</p>
        {!spoilerProtection.ratings && (
          <p className="text-xs opacity-70">
            {score.toFixed(1)} / 10{detail}{votes ? ` (${fmtVotes(votes)})` : ''}
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** Popover on `children` with every list, to put a title or an episode in or start a new list with it. */
function ListPicker({ itemId, target, align, children }: {
  itemId: string
  target?: MediaTarget       // for a title, which can be listed without being in the library
  align: 'start' | 'end'
  children: React.ReactElement
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-64 p-2" align={align}>
        <ListChoices itemId={itemId} target={target} />
      </PopoverContent>
    </Popover>
  )
}

function ListChoices({ itemId, target }: { itemId: string; target?: MediaTarget }) {
  const lists = useStore(s => s.lists)
  const toggleListItem = useStore(s => s.toggleListItem)
  const createListWith = useStore(s => s.createListWith)
  const [name, setName] = useState('')

  const handleCreate = async () => {
    if (!name.trim()) return
    const list = await createListWith(name, itemId, target)
    setName('')
    toast.success(`Added to "${list.name}"`)
  }

  return (
    <>
      <p className="text-xs font-medium text-muted-foreground px-1 pb-1.5 border-b border-border/50 mb-1.5">Your Lists</p>
      {lists.length === 0 && (
        <p className="text-xs text-muted-foreground px-1 py-2">No lists yet. Create one below.</p>
      )}
      <div className="space-y-0.5 mb-2 max-h-60 overflow-y-auto">
        {lists.map((list) => {
          const isSmart = !!list.rules?.enabled
          const inList = list.itemIds.includes(itemId)
          return (
            <button
              key={list.id}
              role="checkbox"
              aria-checked={inList}
              onClick={() => toggleListItem(list, itemId, target)}
              disabled={isSmart}
              title={isSmart ? 'Smart list - items determined by rules' : undefined}
              className={cn(
                'flex items-center gap-2 w-full px-2 py-1.5 rounded-md transition-colors text-left',
                isSmart ? 'cursor-not-allowed opacity-60' : 'hover:bg-secondary cursor-pointer'
              )}
            >
              <div className={cn('h-4 w-4 rounded border flex-shrink-0 flex items-center justify-center transition-colors', inList ? 'bg-primary border-primary' : 'border-border')}>
                {inList && <Check className="h-2.5 w-2.5 text-primary-foreground" />}
              </div>
              <span className="text-sm truncate flex-1">{list.name}</span>
              {isSmart && <Zap className="h-2.5 w-2.5 text-primary flex-shrink-0" />}
            </button>
          )
        })}
      </div>
      <div className="border-t border-border/50 pt-2">
        <p className="text-xs text-muted-foreground px-1 mb-1.5">Create new list</p>
        <div className="flex gap-1.5">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="List name..."
            aria-label="New list name"
            className="h-7 text-xs"
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
          />
          <Button size="sm" className="h-7 px-2 text-xs flex-shrink-0" onClick={handleCreate} disabled={!name.trim()}>
            Create
          </Button>
        </div>
      </div>
    </>
  )
}

interface EpisodeRowProps {
  ep: TMDbEpisode
  target: MediaTarget
  progress: EpisodeProgress | undefined
  inLibrary: boolean
  playsCount: number
  listed: boolean
  owned: boolean
  onLog: (ep: TMDbEpisode) => void
  onViewPlays: (ep: TMDbEpisode) => void
}

// Memoised: a long show has hundreds of these, and opening a dialog or logging one
// episode changes nothing for the others.
const EpisodeRow = memo(function EpisodeRow({
  ep, target, progress, inLibrary, playsCount, listed, owned, onLog, onViewPlays
}: EpisodeRowProps) {
  const navigate = useNavigate()
  const { ratingSystem, spoilerProtection } = useStore(s => s.settings)
  const [replayOpen, setReplayOpen] = useState(false)
  const [ratingOpen, setRatingOpen] = useState(false)
  const libId = `${target.mediaType}:${target.tmdbId}`
  const epKey = epKeyOf(ep)
  const label = episodeLabel(epKey)
  const rating = progress?.rating ?? null
  const watched = !!progress?.watchedAt
  const blurTitle = !watched && spoilerProtection.episodeTitles
  const blurDesc = !watched && spoilerProtection.episodeDescriptions

  // Another watch at the current time, without the modal - always a rewatch.
  const handleReplayNow = async () => {
    setReplayOpen(false)
    await useStore.getState().replayEpisode(target, epKey, `${label}: ${ep.name}`)
    toast.success(`${label} of ${target.title} logged again`)
  }

  const handleRemovePlays = async () => {
    setReplayOpen(false)
    await useStore.getState().removeEpisodePlays(target, epKey)
    toast.success(`Removed all plays of ${label} - ${target.title}`)
  }

  return (
    <div data-ep-key={epKey} className={cn('group rounded-lg border transition-colors', watched ? 'border-primary/20 bg-primary/5' : 'border-border/50 bg-card')}>
      <div className="flex items-start gap-3 p-3">
        <Popover open={replayOpen} onOpenChange={setReplayOpen}>
          <PopoverAnchor asChild>
            <button
              onClick={() => watched ? setReplayOpen(true) : onLog(ep)}
              className={cn(
                'h-7 w-7 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 transition-colors cursor-pointer',
                watched ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:border-primary'
              )}
              aria-label={watched ? `${label} watched, options` : `Log ${label}`}
            >
              {watched && <Check className="h-3.5 w-3.5" />}
            </button>
          </PopoverAnchor>
          <PopoverContent align="start" sideOffset={6} className="w-60 p-1">
            <button
              className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-secondary transition-colors cursor-pointer"
              onClick={handleReplayNow}
            >
              <p className="font-medium">Log again now</p>
              <p className="text-xs text-muted-foreground mt-0.5">Add another play at the current time</p>
            </button>
            <button
              className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-secondary transition-colors cursor-pointer"
              onClick={() => { onLog(ep); setReplayOpen(false) }}
            >
              <p className="font-medium">Log again with a different date</p>
              <p className="text-xs text-muted-foreground mt-0.5">Choose a specific date and time</p>
            </button>
            {playsCount > 0 && (
              <>
                <div className="h-px bg-border mx-2 my-1" />
                {playsCount > 1 && (
                  <button
                    className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-destructive/10 text-destructive transition-colors cursor-pointer"
                    onClick={() => { onViewPlays(ep); setReplayOpen(false) }}
                  >
                    <p className="font-medium">Remove a specific play</p>
                    <p className="text-xs text-destructive/70 mt-0.5">View all {playsCount} plays and remove one</p>
                  </button>
                )}
                <button
                  className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-destructive/10 text-destructive transition-colors cursor-pointer"
                  onClick={handleRemovePlays}
                >
                  <p className="font-medium">Remove all plays</p>
                  <p className="text-xs text-destructive/70 mt-0.5">Mark as unwatched and clear history</p>
                </button>
              </>
            )}
          </PopoverContent>
        </Popover>

        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-2 min-w-0">
            <span className="text-xs font-mono text-muted-foreground flex-shrink-0 mt-0.5">E{ep.episode_number}</span>
            <SpoilerText blur={blurTitle} className="text-sm font-medium break-words">
              {ep.name}
            </SpoilerText>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            {ep.air_date && <span className="text-xs text-muted-foreground">{fmtDate(ep.air_date, 'MMM d, yyyy')}</span>}
            {owned && <Archive className="h-3 w-3 text-warning" aria-label="In collection" />}
            {!!ep.runtime && <span className="text-xs text-muted-foreground">{fmtRuntime(ep.runtime)}</span>}
            {ep.vote_average > 0 && (
              <span className="text-xs text-muted-foreground">
                <CommunityScore score={ep.vote_average} votes={ep.vote_count} starClassName="h-3 w-3 fill-muted-foreground/50 text-muted-foreground/50" />
              </span>
            )}
            {watched && playsCount > 0 && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Repeat2 className="h-3 w-3" />
                {playsCount} {playsCount === 1 ? 'play' : 'plays'}
                <button
                  onClick={() => navigate(`/log?mediaId=${encodeURIComponent(libId)}&episodeKey=${encodeURIComponent(epKey)}`)}
                  className="underline underline-offset-2 hover:text-foreground transition-colors cursor-pointer"
                >
                  see all
                </button>
              </span>
            )}
            {inLibrary && (
              ratingOpen ? (
                <span className="flex items-center gap-1">
                  <RatingInput
                    value={rating}
                    onChange={(v) => { void useStore.getState().setEpisodeRating(target, epKey, v); setRatingOpen(false) }}
                    system={ratingSystem}
                    size="sm"
                  />
                  <button
                    onClick={() => setRatingOpen(false)}
                    className="p-0.5 rounded text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    aria-label="Close rating"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ) : (
                <button
                  onClick={() => setRatingOpen(true)}
                  className={cn(
                    'flex items-center gap-1 px-1.5 py-0.5 rounded text-xs transition-colors cursor-pointer',
                    rating != null
                      ? 'text-warning hover:bg-warning/10'
                      : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                  )}
                  aria-label={`Rate ${label}`}
                >
                  <Star className={cn('h-3 w-3', rating != null && 'fill-warning')} />
                  {rating != null ? (
                    <SpoilerText blur={spoilerProtection.ratings}>
                      {fmtRating(rating, ratingSystem)}
                    </SpoilerText>
                  ) : 'Rate'}
                </button>
              )
            )}
          </div>
          {ep.overview && (
            <SpoilerText blur={blurDesc} className="text-xs text-muted-foreground leading-relaxed mt-1.5 break-words block">
              {ep.overview}
            </SpoilerText>
          )}
        </div>

        <ListPicker itemId={`${libId}::${epKey}`} align="end">
          <button
            className={cn(
              'flex-shrink-0 h-6 w-6 rounded flex items-center justify-center transition-colors cursor-pointer mt-0.5',
              listed
                ? 'text-primary bg-primary/10'
                : 'text-muted-foreground hover:text-foreground hover:bg-secondary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100'
            )}
            aria-label={`Add ${label} to a list`}
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </ListPicker>
      </div>
    </div>
  )
})

function HistoryRow({ entry, title, ratingSystem, timeFormat, displayRating, onEdit, onDelete }: {
  entry: WatchHistoryEntry
  title: string
  ratingSystem: RatingSystem
  timeFormat: TimeFormat
  displayRating?: number | null
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <div className="flex items-start gap-3 p-3 rounded-lg bg-background border border-border/40 transition-colors">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-medium">{entry.episodeTitle ?? title}</p>
          {entry.isRewatch && (
            <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">
              <Repeat2 className="h-2.5 w-2.5" />
              Rewatch
            </span>
          )}
        </div>
        {entry.note && (
          <p className="text-xs text-muted-foreground mt-0.5 italic line-clamp-3 whitespace-pre-wrap">"{entry.note}"</p>
        )}
        {entry.tags && entry.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1">
            {entry.tags.map((tag) => (
              <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">{tag}</span>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground mt-1">
          {fmtDate(entry.watchedAtDT, 'EEE, MMM d, yyyy')} at {fmtDate(entry.watchedAtDT, timePattern(timeFormat))}
        </p>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        {displayRating != null && (
          <span className="flex items-center gap-0.5 text-xs text-warning font-medium">
            <Star className="h-3 w-3 fill-warning" />
            {fmtRating(displayRating, ratingSystem)}
          </span>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground"
          onClick={onEdit}
          aria-label={`Edit this play of ${entry.episodeTitle ?? title}`}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground hover:text-destructive"
          onClick={onDelete}
          aria-label={`Remove this play of ${entry.episodeTitle ?? title}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}

function SpecificPlayRow({ play, index, total, ratingSystem, timeFormat, episodeRating, onRemove }: {
  play: WatchHistoryEntry
  index: number
  total: number
  ratingSystem: RatingSystem
  timeFormat: TimeFormat
  episodeRating?: number | null
  onRemove: () => void
}) {
  const [confirming, setConfirming] = useState(false)

  return (
    <div className={cn(
      'rounded-lg border transition-colors',
      confirming ? 'border-destructive/40 bg-destructive/5' : 'border-border/50 bg-card'
    )}>
      <div className="p-3 space-y-2">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0 space-y-1.5">
            {/* Play number badge */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                Play {index} of {total}
              </span>
              {index === 1 && (
                <span className="text-[10px] font-medium text-primary">Most recent</span>
              )}
            </div>

            {/* Date + time + relative */}
            <div>
              <p className="text-sm font-medium leading-tight">
                {fmtDate(play.watchedAtDT, 'EEEE, MMMM d, yyyy')}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {fmtDate(play.watchedAtDT, timePattern(timeFormat))}
                <span className="mx-1.5 opacity-40">-</span>
                {fmtRelative(play.watchedAtDT)}
              </p>
            </div>

            {/* Rating - episode-level rating shared across all plays */}
            {episodeRating != null && (
              <span className="inline-flex items-center gap-1 text-xs text-warning font-medium">
                <Star className="h-3 w-3 fill-warning" />
                {fmtRating(episodeRating, ratingSystem)}
              </span>
            )}

            {/* Note */}
            {play.note && (
              <p className="text-xs text-muted-foreground italic leading-relaxed whitespace-pre-wrap border-l-2 border-border pl-2">
                "{play.note}"
              </p>
            )}

            {/* Tags */}
            {play.tags && play.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {play.tags.map((tag) => (
                  <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">{tag}</span>
                ))}
              </div>
            )}
          </div>

          {!confirming && (
            <Button
              size="icon-sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive flex-shrink-0 mt-0.5"
              onClick={() => setConfirming(true)}
              aria-label="Remove this play"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {confirming && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-destructive/20">
            <p className="text-xs text-destructive font-medium">Remove this play?</p>
            <div className="flex gap-1.5">
              <Button size="sm" variant="ghost" className="h-6 text-xs px-2" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="destructive" className="h-6 text-xs px-2" onClick={onRemove}>
                Remove
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function DetailSkeleton() {
  return (
    <div className="h-full">
      <Skeleton className="h-72 w-full rounded-none" />
      <div className="p-6 space-y-4">
        <div className="flex gap-6">
          <Skeleton className="w-36 h-52 rounded-xl flex-shrink-0" />
          <div className="flex-1 space-y-3 pt-0">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-32" />
          </div>
        </div>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    </div>
  )
}
