import React, { useMemo, useState } from 'react'
import ReactDOM from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { differenceInCalendarDays } from 'date-fns'
import { useStore } from '../lib/store'
import {
  cn, dayKey, episodeLabel, fmtRating, fmtRuntime, GENRE_NAMES, parseDateMs, posterUrl, ratingDateProxy, readChoice
} from '../lib/utils'
import { isSeen, playMinutes } from '../lib/mediaStats'
import { episodesSeen, playsOf } from '../lib/plays'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, CartesianGrid, ReferenceLine,
  LineChart, Line, Legend
} from 'recharts'
import { ScrollArea } from '../components/ui/scroll-area'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { EmptyState } from '../components/shared/EmptyState'
import {
  BarChart2, BarChart3, Star, Clock, Film, Tv, ArrowRight, Repeat2,
  CalendarDays, Timer, Activity, Sparkles, TrendingUp, PieChart as PieChartIcon,
  Flame, Tag
} from 'lucide-react'
import { Button } from '../components/ui/button'
import type { LibraryEntry } from '../types'

const COLORS = {
  primary: 'hsl(262 33% 66%)',
  teal: 'hsl(176 53% 55%)',
  warning: 'hsl(44 84% 59%)',
  success: 'hsl(155 60% 60%)',
  info: 'hsl(205 60% 66%)',
  muted: 'hsl(249 11% 45%)',
  card: 'hsl(228 25% 18%)',
  border: 'hsl(228 20% 24%)',
  fg: 'hsl(250 29% 91%)'
}

const TOOLTIP_STYLE: React.CSSProperties = {
  background: COLORS.card,
  border: `1px solid ${COLORS.border}`,
  borderRadius: 8,
  fontSize: 12,
  padding: '8px 10px',
  lineHeight: 1.4,
  boxShadow: '0 6px 16px -4px rgba(0, 0, 0, 0.35)'
}
const TOOLTIP_LABEL_STYLE: React.CSSProperties = { color: COLORS.fg, fontWeight: 600, marginBottom: 2 }
const TOOLTIP_ITEM_STYLE: React.CSSProperties = { color: COLORS.fg }
const cursorFill = (hsl: string) => ({ fill: `hsl(${hsl} / 0.12)` })

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type Period = number | 'all'

// True if `when` falls in the selected period (any time when 'all', else the same
// calendar year). The single period predicate shared by every rating aggregation.
function inPeriod(when: string | number | null | undefined, period: Period): boolean {
  return period === 'all' ? true : when != null && new Date(when).getFullYear() === period
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function fmtAvgTime(minutes: number): string {
  if (minutes < 1) return '0m'
  if (minutes < 60) return `${Math.round(minutes)}m`
  return `${(minutes / 60).toFixed(1)}h`
}

function fmtAvgCount(n: number): string {
  if (n === 0) return '0'
  if (n < 10) return n.toFixed(1)
  return Math.round(n).toLocaleString()
}

function parseCellDate(dateStr: string): Date {
  return dateStr.length === 5
    ? new Date(`2024-${dateStr}T12:00:00`)
    : new Date(`${dateStr}T12:00:00`)
}

/** A choice that is remembered between visits. */
function useSavedChoice<T extends string>(key: string, allowed: readonly T[], fallback: T) {
  const [value, setValue] = useState(() => readChoice(key, allowed, fallback))
  const choose = (v: T) => {
    localStorage.setItem(key, v)
    setValue(v)
  }
  return [value, choose] as const
}

// Also the order in which equal ratings are listed.
const RATED_KINDS = ['movies', 'episodes', 'tv', 'seasons'] as const

interface Rated {
  kind: typeof RATED_KINDS[number]
  entry: LibraryEntry
  rating: number
  episodeKey?: string
}

export function Stats() {
  const navigate = useNavigate()
  const library = useStore(s => s.library)
  const watchHistory = useStore(s => s.watchHistory)
  const settings = useStore(s => s.settings)
  const yearOptions = useMemo<Period[]>(() => {
    const years = new Set([new Date().getFullYear(), ...watchHistory.map(h => new Date(h.watchedAt).getFullYear())])
    return [...[...years].sort((a, b) => b - a), 'all']
  }, [watchHistory])

  const [period, setPeriod] = useState<Period>(() => {
    const saved = localStorage.getItem('stats-period')
    return yearOptions.find(y => String(y) === saved) ?? new Date().getFullYear()
  })

  const handleSetPeriod = (p: Period) => {
    localStorage.setItem('stats-period', String(p))
    setPeriod(p)
  }

  const [showSort, setShowSort] = useSavedChoice('stats-show-sort', ['episodes', 'time'], 'episodes')
  const [movieSort, setMovieSort] = useSavedChoice('stats-movie-sort', ['plays', 'time'], 'plays')
  const [topRatedKind, setTopRatedKind] = useSavedChoice('stats-top-rated-kind', ['all', 'movies', 'tv', 'episodes'], 'all')

  // Build a /log URL that scopes to the current period (year or all-time)
  // so a chart click drills down without losing the year context.
  const buildLogUrl = (extra: Record<string, string | number>) => {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(extra)) params.set(k, String(v))
    if (period !== 'all' && !('year' in extra) && !('dateFrom' in extra)) {
      params.set('year', String(period))
    }
    return `/log?${params.toString()}`
  }

  const entries = useMemo(() => Object.values(library), [library])

  const periodHistory = useMemo(
    () => period === 'all'
      ? watchHistory
      : watchHistory.filter(h => new Date(h.watchedAt).getFullYear() === period),
    [watchHistory, period]
  )

  // Titles seen: for a year those played in it, and for all time also the ones that
  // were marked as watched without a play.
  const titles = useMemo(
    () => period === 'all'
      ? entries.filter(isSeen)
      : [...new Set(periodHistory.map(h => h.mediaId))].flatMap(id => library[id] ?? []),
    [entries, periodHistory, period, library]
  )
  const moviesWatched = titles.filter(e => e.mediaType === 'movie').length
  const showsWatched = titles.length - moviesWatched

  const episodesWatched = useMemo(() => episodesSeen(periodHistory), [periodHistory])

  const totalMinutes = useMemo(
    () => periodHistory.reduce((sum, h) => sum + playMinutes(library[h.mediaId], h.episodeKey), 0),
    [periodHistory, library]
  )

  const rewatchCount = useMemo(() => periodHistory.filter(h => h.isRewatch).length, [periodHistory])

  const activeDays = useMemo(() => new Set(periodHistory.map(h => dayKey(h.watchedAt))).size, [periodHistory])

  const periodEpisodes = useMemo(() => periodHistory.filter(h => !!h.episodeKey).length, [periodHistory])

  const avgMinutesPerDay = activeDays > 0 ? totalMinutes / activeDays : 0
  const avgEpisodesPerDay = activeDays > 0 ? periodEpisodes / activeDays : 0

  const totalPeriodDays = useMemo(() => {
    const today = new Date()
    if (period !== 'all') {
      const end = period === today.getFullYear() ? today : new Date(period, 11, 31)
      return differenceInCalendarDays(end, new Date(period, 0, 1)) + 1
    }
    const first = watchHistory[watchHistory.length - 1]     // kept newest first
    return first ? Math.max(1, differenceInCalendarDays(today, first.watchedAt) + 1) : 0
  }, [period, watchHistory])

  const avgMinutesPerAllDays = totalPeriodDays > 0 ? totalMinutes / totalPeriodDays : 0
  const avgEpisodesPerAllDays = totalPeriodDays > 0 ? periodEpisodes / totalPeriodDays : 0

  const topWeekday = useMemo(() => {
    if (periodHistory.length === 0) return null
    const counts = new Array(7).fill(0)
    for (const h of periodHistory) counts[new Date(h.watchedAt).getDay()]++
    const idx = counts.indexOf(Math.max(...counts))
    return { name: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][idx], count: counts[idx] }
  }, [periodHistory])

  const maxStars = settings.ratingSystem === '5star' ? 5 : 10

  // What was played in the period: ids of titles, and of their episodes.
  const playedIds = useMemo(() => {
    const ids = new Set<string>()
    for (const h of periodHistory) {
      ids.add(h.mediaId)
      if (h.episodeKey) ids.add(`${h.mediaId}::${h.episodeKey}`)
    }
    return ids
  }, [periodHistory])

  // One rating per thing the user rated, never per play: movies, shows, seasons and
  // episodes. They live on the library entry, plays carry none. A year has the ratings
  // of what was watched in it, a season going with its show.
  const rated = useMemo(() => {
    const rows: Rated[] = []
    for (const entry of entries) {
      for (const [episodeKey, p] of Object.entries(entry.tvProgress ?? {})) {
        if (p.rating != null && (period === 'all' || playedIds.has(`${entry.id}::${episodeKey}`))) {
          rows.push({ kind: 'episodes', entry, rating: p.rating, episodeKey })
        }
      }
      if (!playedIds.has(entry.id) && !inPeriod(entry.watchedDate, period)) continue
      if (entry.userRating != null) {
        rows.push({ kind: entry.mediaType === 'movie' ? 'movies' : 'tv', entry, rating: entry.userRating })
      }
      for (const rating of Object.values(entry.seasonRatings ?? {})) {
        if (rating != null) rows.push({ kind: 'seasons', entry, rating })
      }
    }
    return rows
  }, [entries, period, playedIds])

  const ratingDist = useMemo(() => {
    const counts = new Array<number>(maxStars).fill(0)
    for (const { rating } of rated) {
      const r = Math.round(rating)
      if (r >= 1 && r <= maxStars) counts[r - 1]++
    }
    return counts.map((count, i) => ({ r: i + 1, count }))
  }, [rated, maxStars])

  const avgRating = rated.length > 0
    ? round1(rated.reduce((sum, { rating }) => sum + rating, 0) / rated.length)
    : null

  const topRated = useMemo(
    () => rated
      .filter(r => topRatedKind === 'all' ? r.kind !== 'seasons' : r.kind === topRatedKind)
      .sort((a, b) => b.rating - a.rating || RATED_KINDS.indexOf(a.kind) - RATED_KINDS.indexOf(b.kind))
      .slice(0, 8),
    [rated, topRatedKind]
  )

  const timelineData = useMemo(() => {
    if (period !== 'all') {
      const counts = new Array<number>(12).fill(0)
      for (const h of periodHistory) counts[new Date(h.watchedAt).getMonth()]++
      return counts.map((count, i) => ({ label: MONTHS[i], count }))
    }
    const years: Record<number, number> = {}
    for (const h of periodHistory) {
      const y = new Date(h.watchedAt).getFullYear()
      years[y] = (years[y] ?? 0) + 1
    }
    return Object.entries(years)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([year, count]) => ({ label: year, count }))
  }, [periodHistory, period])

  const ratingOverTime = useMemo(() => {
    // A rating is one event at one moment, so it lands in exactly one bucket: the
    // time it was given (userRatingAt / EpisodeProgress.ratedAt / seasonRatedAt,
    // stamped on write). Sourced from the library, not watch history - a rewatch
    // never re-counts a rating. Movies, Shows (a show's overall rating), Seasons and
    // Episodes are tracked on separate lines so one binge can't swamp another.
    // Combined is the true weighted average over every rating in the bucket.
    const bucketOf = (t: number): number => (period === 'all' ? new Date(t).getFullYear() : new Date(t).getMonth())
    const movieAcc = new Map<number, { sum: number; count: number }>()
    const showAcc = new Map<number, { sum: number; count: number }>()
    const seasonAcc = new Map<number, { sum: number; count: number }>()
    const episodeAcc = new Map<number, { sum: number; count: number }>()
    const add = (acc: Map<number, { sum: number; count: number }>, bucket: number, r: number): void => {
      const cur = acc.get(bucket) ?? { sum: 0, count: 0 }
      cur.sum += r
      cur.count++
      acc.set(bucket, cur)
    }
    for (const e of entries) {
      // Overall rating: movies on the Movies line, shows on the Shows line.
      if (e.userRating != null) {
        const t = e.userRatingAt ?? ratingDateProxy(e)
        if (inPeriod(t, period)) add(e.mediaType === 'movie' ? movieAcc : showAcc, bucketOf(t), e.userRating)
      }
      // Individual episode ratings.
      if (e.tvProgress) {
        for (const p of Object.values(e.tvProgress)) {
          if (p.rating == null) continue
          const t = p.ratedAt ?? parseDateMs(p.watchedAt) ?? ratingDateProxy(e)
          if (inPeriod(t, period)) add(episodeAcc, bucketOf(t), p.rating)
        }
      }
      // Per-season ratings.
      if (e.seasonRatings) {
        for (const [snStr, v] of Object.entries(e.seasonRatings)) {
          if (v == null) continue
          const t = e.seasonRatedAt?.[Number(snStr)] ?? ratingDateProxy(e)
          if (inPeriod(t, period)) add(seasonAcc, bucketOf(t), v)
        }
      }
    }
    const avgOf = (acc: Map<number, { sum: number; count: number }>, b: number): number | null => {
      const d = acc.get(b)
      return d && d.count > 0 ? round1(d.sum / d.count) : null
    }
    const point = (b: number, label: string) => {
      const accs = [movieAcc, showAcc, seasonAcc, episodeAcc]
      // Weighted across all ratings in the bucket (not the mean of the line
      // averages), so 100 episodes don't count the same as 1 movie.
      const totalCount = accs.reduce((n, a) => n + (a.get(b)?.count ?? 0), 0)
      const totalSum = accs.reduce((n, a) => n + (a.get(b)?.sum ?? 0), 0)
      const combined = totalCount > 0 ? round1(totalSum / totalCount) : null
      return {
        label,
        movies: avgOf(movieAcc, b),
        shows: avgOf(showAcc, b),
        seasons: avgOf(seasonAcc, b),
        episodes: avgOf(episodeAcc, b),
        combined,
      }
    }
    if (period !== 'all') {
      return MONTHS.map((label, i) => point(i, label))
    }
    const years = [...new Set([...movieAcc.keys(), ...showAcc.keys(), ...seasonAcc.keys(), ...episodeAcc.keys()])].sort((a, b) => a - b)
    return years.map((y) => point(y, String(y)))
  }, [entries, period])

  const hasRatingOverTime = ratingOverTime.some(d => d.combined != null)

  const typeDist = useMemo(() => {
    let movies = 0
    let episodes = 0
    for (const h of periodHistory) {
      if (h.episodeKey) episodes++
      else if (library[h.mediaId]?.mediaType === 'movie') movies++
    }
    return [
      { name: 'Movies', value: movies, color: COLORS.primary, filter: 'movie' as const },
      { name: 'Episodes', value: episodes, color: COLORS.teal, filter: 'episode' as const }
    ].filter(d => d.value > 0)
  }, [periodHistory, library])

  const genreDist = useMemo(() => {
    const counts: Record<number, number> = {}
    for (const e of titles) for (const id of e.genreIds ?? []) counts[id] = (counts[id] ?? 0) + 1
    return Object.entries(counts)
      .map(([id, count]) => ({ id: Number(id), name: GENRE_NAMES[Number(id)], count }))
      .filter(g => g.name)
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
  }, [titles])

  const decadeDist = useMemo(() => {
    const counts: Record<number, number> = {}
    for (const e of titles) {
      if (e.releaseYear) {
        const decade = Math.floor(e.releaseYear / 10) * 10
        counts[decade] = (counts[decade] ?? 0) + 1
      }
    }
    return Object.entries(counts)
      .map(([decade, count]) => ({ decade: `${decade}s`, count }))
      .sort((a, b) => parseInt(a.decade) - parseInt(b.decade))
  }, [titles])

  // Plays per day of the year, or per calendar day of all years together.
  const heatmapData = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const h of periodHistory) {
      const day = period === 'all' ? dayKey(h.watchedAt).slice(5) : dayKey(h.watchedAt)
      counts[day] = (counts[day] ?? 0) + 1
    }
    return counts
  }, [periodHistory, period])

  // A movie counts its plays, a show its different episodes: a rewatch only adds to its time.
  const mostWatched = useMemo(() => {
    const totals = new Map<string, { entry: LibraryEntry; count: number; minutes: number }>()
    const seen = new Set<string>()
    for (const h of periodHistory) {
      const entry = library[h.mediaId]
      if (!entry) continue
      const t = totals.get(entry.id) ?? { entry, count: 0, minutes: 0 }
      const episode = `${entry.id}::${h.episodeKey}`
      if (!h.episodeKey || !seen.has(episode)) t.count++
      seen.add(episode)
      t.minutes += playMinutes(entry, h.episodeKey)
      totals.set(entry.id, t)
    }
    return [...totals.values()]
  }, [periodHistory, library])

  const topTen = (movies: boolean, by: 'count' | 'minutes') => mostWatched
    .filter(({ entry }) => (entry.mediaType === 'movie') === movies)
    .sort((a, b) => b[by] - a[by])
    .slice(0, 10)
  const mostWatchedMovies = topTen(true, movieSort === 'time' ? 'minutes' : 'count')
  const mostWatchedShows = topTen(false, showSort === 'time' ? 'minutes' : 'count')

  if (entries.length === 0 && watchHistory.length === 0) {
    return (
      <div className="h-full flex items-center justify-center">
        <EmptyState
          icon={BarChart2}
          title="No stats yet"
          description="Add movies and TV shows to your library to see your stats."
        />
      </div>
    )
  }

  return (
    <ScrollArea className="h-full">
      <div className="view-container p-6 w-full space-y-6">
        {/* Header with year filter */}
        <div className="flex items-end justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <h1 className="font-serif text-3xl font-normal leading-tight">Statistics</h1>
            <p className="text-xs text-muted-foreground mt-1">
              {period === 'all'
                ? `${periodHistory.length.toLocaleString()} log entries across all time`
                : `${periodHistory.length.toLocaleString()} log entries in ${period}`}
            </p>
          </div>
          <div className="flex overflow-x-auto bg-secondary/60 rounded-lg p-0.5 gap-0.5 max-w-full shrink-0 border border-border/40">
            {yearOptions.map(y => (
              <button
                key={String(y)}
                onClick={() => handleSetPeriod(y)}
                aria-pressed={period === y}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer whitespace-nowrap flex-shrink-0',
                  period === y
                    ? 'bg-card text-foreground shadow-sm ring-1 ring-border/60'
                    : 'text-muted-foreground hover:text-foreground hover:bg-card/40'
                )}
              >
                {y === 'all' ? 'All time' : String(y)}
              </button>
            ))}
          </div>
        </div>

        {/* At a glance */}
        <section className="space-y-3">
          <CategoryHeader title="At a glance" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatBox icon={Film} label="Movies" value={moviesWatched} tone="primary" />
            <StatBox icon={Tv} label="TV Shows" value={showsWatched} tone="teal" />
            <StatBox icon={BarChart2} label="Episodes" value={episodesWatched} tone="warning" />
            <StatBox icon={Clock} label="Log entries" value={periodHistory.length} tone="success" />
          </div>
          {(totalMinutes > 0 || rewatchCount > 0) && (
            <div className={cn('grid gap-3', totalMinutes > 0 && rewatchCount > 0 ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2')}>
              {totalMinutes > 0 && (
                <StatBox
                  icon={Clock}
                  label={period === 'all' ? 'Hours watched' : `Hours in ${period}`}
                  valueStr={fmtRuntime(totalMinutes)}
                  tone="info"
                />
              )}
              {rewatchCount > 0 && (
                <StatBox
                  icon={Repeat2}
                  label="Rewatches"
                  value={rewatchCount}
                  tone="primary"
                />
              )}
            </div>
          )}
        </section>

        {/* Watching pace */}
        {activeDays > 0 && (
          <section className="space-y-3">
            <CategoryHeader title="Watching pace" />
            <div className="space-y-1.5">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-medium px-0.5">On days with activity</p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <StatBox icon={CalendarDays} label="Active days" value={activeDays} tone="teal" />
                {totalMinutes > 0 && (
                  <StatBox icon={Timer} label="Time / day" valueStr={fmtAvgTime(avgMinutesPerDay)} tone="info" />
                )}
                {periodEpisodes > 0 && (
                  <StatBox icon={Activity} label="Episodes / day" valueStr={fmtAvgCount(avgEpisodesPerDay)} tone="warning" />
                )}
                {topWeekday && (
                  <StatBox icon={Sparkles} label="Top weekday" valueStr={topWeekday.name} tone="primary" />
                )}
              </div>
            </div>
            {totalPeriodDays > 0 && (totalMinutes > 0 || periodEpisodes > 0) && (
              <div className="space-y-1.5">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-medium px-0.5">
                  Across all {totalPeriodDays.toLocaleString()} days
                </p>
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                  {totalMinutes > 0 && (
                    <StatBox icon={Timer} label="Time / day" valueStr={fmtAvgTime(avgMinutesPerAllDays)} tone="info" />
                  )}
                  {periodEpisodes > 0 && (
                    <StatBox icon={Activity} label="Episodes / day" valueStr={fmtAvgCount(avgEpisodesPerAllDays)} tone="warning" />
                  )}
                  <StatBox
                    icon={CalendarDays}
                    label="Active rate"
                    valueStr={`${Math.round((activeDays / totalPeriodDays) * 100)}%`}
                    tone="success"
                  />
                </div>
              </div>
            )}
          </section>
        )}

        {/* Ratings */}
        {(rated.length > 0 || hasRatingOverTime) && (
          <section className="space-y-3">
            <CategoryHeader title="Ratings" />
            {rated.length > 0 && (
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                <StatBox
                  icon={BarChart3}
                  label="Ratings given"
                  value={rated.length}
                  tone="warning"
                />
                <StatBox
                  icon={Star}
                  label="Average rating"
                  valueStr={fmtRating(avgRating, settings.ratingSystem)}
                  tone="warning"
                />
                <StatBox
                  icon={Sparkles}
                  label="Most given"
                  valueStr={fmtRating(ratingDist.reduce((most, d) => d.count > most.count ? d : most).r, settings.ratingSystem)}
                  tone="warning"
                />
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {rated.length > 0 && (
                <Card>
                  <ChartCardHeader
                    icon={BarChart3}
                    title="Rating Distribution"
                    tone="warning"
                    subtitle={`Average ${fmtRating(avgRating, settings.ratingSystem)} across ${rated.length} ratings`}
                  />
                  <CardContent>
                    <ResponsiveContainer width="100%" height={180}>
                      <BarChart
                        data={ratingDist}
                        margin={{ top: 8, right: 4, left: -20, bottom: 0 }}
                        className="cursor-pointer"
                        onClick={(e: { activePayload?: Array<{ payload?: { r?: number; count?: number } }> }) => {
                          const data = e?.activePayload?.[0]?.payload
                          if (!data?.r || !data.count) return
                          navigate(buildLogUrl({ rating: data.r }))
                        }}
                      >
                        <defs>
                          <linearGradient id="ratingBarFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={COLORS.warning} stopOpacity={0.95} />
                            <stop offset="100%" stopColor={COLORS.warning} stopOpacity={0.55} />
                          </linearGradient>
                        </defs>
                        <XAxis dataKey="r" tick={{ fontSize: 10, fill: COLORS.muted }} />
                        <YAxis tick={{ fontSize: 10, fill: COLORS.muted }} allowDecimals={false} />
                        <Tooltip
                          contentStyle={TOOLTIP_STYLE}
                          labelStyle={TOOLTIP_LABEL_STYLE}
                          itemStyle={TOOLTIP_ITEM_STYLE}
                          labelFormatter={(r: number) => fmtRating(r, settings.ratingSystem)}
                          cursor={cursorFill('44 84% 59%')}
                        />
                        {avgRating != null && (
                          <ReferenceLine x={Math.round(avgRating)} stroke={COLORS.warning} strokeDasharray="3 3" label={{ value: 'avg', fill: COLORS.warning, fontSize: 10 }} />
                        )}
                        <Bar dataKey="count" name="Ratings" fill="url(#ratingBarFill)" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              )}
              {hasRatingOverTime && (
                <Card>
                  <ChartCardHeader
                    icon={TrendingUp}
                    title="Average Rating Over Time"
                    tone="warning"
                    subtitle={period === 'all' ? 'Yearly average by date rated (movies, shows, seasons, episodes, combined)' : 'Monthly average by date rated (movies, shows, seasons, episodes, combined)'}
                  />
                  <CardContent>
                    <ResponsiveContainer width="100%" height={190}>
                      <LineChart data={ratingOverTime} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: COLORS.muted }} />
                        <YAxis
                          tick={{ fontSize: 10, fill: COLORS.muted }}
                          domain={[1, maxStars]}
                          allowDecimals={false}
                        />
                        <Tooltip
                          contentStyle={TOOLTIP_STYLE}
                          labelStyle={TOOLTIP_LABEL_STYLE}
                          itemStyle={TOOLTIP_ITEM_STYLE}
                          formatter={(val, name) => [val != null ? fmtRating(Number(val), settings.ratingSystem) : 'No data', name]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, color: COLORS.muted }} />
                        <Line
                          type="monotone" dataKey="movies" name="Movies"
                          stroke={COLORS.info} strokeWidth={2} connectNulls
                          dot={{ fill: COLORS.info, r: 3, strokeWidth: 0 }}
                          activeDot={{ fill: COLORS.info, r: 5, stroke: COLORS.card, strokeWidth: 2 }}
                        />
                        <Line
                          type="monotone" dataKey="shows" name="Shows"
                          stroke={COLORS.primary} strokeWidth={2} connectNulls
                          dot={{ fill: COLORS.primary, r: 3, strokeWidth: 0 }}
                          activeDot={{ fill: COLORS.primary, r: 5, stroke: COLORS.card, strokeWidth: 2 }}
                        />
                        <Line
                          type="monotone" dataKey="seasons" name="Seasons"
                          stroke={COLORS.success} strokeWidth={2} connectNulls
                          dot={{ fill: COLORS.success, r: 3, strokeWidth: 0 }}
                          activeDot={{ fill: COLORS.success, r: 5, stroke: COLORS.card, strokeWidth: 2 }}
                        />
                        <Line
                          type="monotone" dataKey="episodes" name="Episodes"
                          stroke={COLORS.teal} strokeWidth={2} connectNulls
                          dot={{ fill: COLORS.teal, r: 3, strokeWidth: 0 }}
                          activeDot={{ fill: COLORS.teal, r: 5, stroke: COLORS.card, strokeWidth: 2 }}
                        />
                        <Line
                          type="monotone" dataKey="combined" name="Combined"
                          stroke={COLORS.warning} strokeWidth={2.5} connectNulls
                          dot={{ fill: COLORS.warning, r: 3, strokeWidth: 0 }}
                          activeDot={{ fill: COLORS.warning, r: 5, stroke: COLORS.card, strokeWidth: 2 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              )}
            </div>
          </section>
        )}

        {/* Library composition */}
        {(typeDist.length > 0 || decadeDist.length > 1 || genreDist.length > 0) && (
          <section className="space-y-3">
            <CategoryHeader title="Library composition" />
            {(typeDist.length > 0 || decadeDist.length > 1) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {typeDist.length > 0 && (
                  <Card>
                    <ChartCardHeader
                      icon={PieChartIcon}
                      title={period === 'all' ? 'Watch Breakdown' : `Watched in ${period}`}
                      tone="primary"
                    />
                    <CardContent>
                      {(() => {
                        const total = typeDist.reduce((acc, d) => acc + d.value, 0)
                        return (
                          <div className="flex items-center gap-5">
                            <div className="relative shrink-0">
                              <ResponsiveContainer width={160} height={160}>
                                <PieChart>
                                  <Pie
                                    data={typeDist}
                                    cx="50%"
                                    cy="50%"
                                    innerRadius={54}
                                    outerRadius={76}
                                    dataKey="value"
                                    paddingAngle={3}
                                    cornerRadius={5}
                                    startAngle={90}
                                    endAngle={-270}
                                    stroke="none"
                                    cursor="pointer"
                                    onClick={(data: { filter?: string }) => {
                                      if (data?.filter) navigate(buildLogUrl({ mediaFilter: data.filter }))
                                    }}
                                  >
                                    {typeDist.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                                  </Pie>
                                  <Tooltip
                                    contentStyle={TOOLTIP_STYLE}
                                    labelStyle={TOOLTIP_LABEL_STYLE}
                                    itemStyle={TOOLTIP_ITEM_STYLE}
                                    formatter={(value: number, name: string) => [`${value} (${Math.round((value / total) * 100)}%)`, name]}
                                  />
                                </PieChart>
                              </ResponsiveContainer>
                              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                                <p className="text-2xl font-bold leading-none tabular-nums">{total.toLocaleString()}</p>
                                <p className="text-[9px] text-muted-foreground mt-1.5 uppercase tracking-wider font-semibold">
                                  Plays
                                </p>
                              </div>
                            </div>
                            <div className="space-y-2 flex-1 min-w-0">
                              {typeDist.map(d => {
                                const pct = Math.round((d.value / total) * 100)
                                return (
                                  <button
                                    key={d.name}
                                    type="button"
                                    onClick={() => navigate(buildLogUrl({ mediaFilter: d.filter }))}
                                    className="group min-w-0 w-full text-left rounded-md p-1.5 -m-1.5 cursor-pointer hover:bg-secondary/50 transition-colors"
                                  >
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: d.color }} />
                                        <span className="text-xs text-muted-foreground truncate group-hover:text-foreground transition-colors">{d.name}</span>
                                      </div>
                                      <div className="flex items-baseline gap-1.5 flex-shrink-0 tabular-nums">
                                        <span className="text-sm font-semibold">{d.value}</span>
                                        <span className="text-[10px] text-muted-foreground/70">{pct}%</span>
                                      </div>
                                    </div>
                                    <div className="h-1 rounded-full bg-secondary/60 overflow-hidden">
                                      <div
                                        className="h-full rounded-full transition-all"
                                        style={{ width: `${pct}%`, background: d.color, opacity: 0.85 }}
                                      />
                                    </div>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })()}
                    </CardContent>
                  </Card>
                )}
                {decadeDist.length > 1 && (
                  <Card>
                    <ChartCardHeader icon={CalendarDays} title="By Decade" tone="info" />
                    <CardContent>
                      <ResponsiveContainer width="100%" height={160}>
                        <BarChart
                          data={decadeDist}
                          margin={{ top: 4, right: 4, left: -20, bottom: 0 }}
                          className="cursor-pointer"
                          onClick={(e: { activePayload?: Array<{ payload?: { decade?: string; count?: number } }> }) => {
                            const data = e?.activePayload?.[0]?.payload
                            if (!data?.decade || !data.count) return
                            const decade = parseInt(data.decade, 10)
                            if (Number.isNaN(decade)) return
                            navigate(buildLogUrl({ decade }))
                          }}
                        >
                          <defs>
                            <linearGradient id="decadeBarFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor={COLORS.info} stopOpacity={0.95} />
                              <stop offset="100%" stopColor={COLORS.info} stopOpacity={0.55} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} vertical={false} />
                          <XAxis dataKey="decade" tick={{ fontSize: 10, fill: COLORS.muted }} />
                          <YAxis tick={{ fontSize: 10, fill: COLORS.muted }} allowDecimals={false} />
                          <Tooltip
                            contentStyle={TOOLTIP_STYLE}
                            labelStyle={TOOLTIP_LABEL_STYLE}
                            itemStyle={TOOLTIP_ITEM_STYLE}
                            cursor={cursorFill('205 60% 66%')}
                          />
                          <Bar dataKey="count" name="Titles" fill="url(#decadeBarFill)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}
            {genreDist.length > 0 && (
              <Card>
                <ChartCardHeader icon={Tag} title="Most Watched Genres" tone="primary" />
                <CardContent>
                  <div className="space-y-1">
                    {genreDist.map(g => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => navigate(buildLogUrl({ genre: g.id }))}
                        className="group flex items-center gap-3 w-full text-left rounded-md px-2 py-1.5 -mx-2 cursor-pointer hover:bg-secondary/50 transition-colors"
                      >
                        <span className="text-xs text-muted-foreground w-24 flex-shrink-0 truncate group-hover:text-foreground transition-colors">{g.name}</span>
                        <div className="flex-1 h-2 rounded-full bg-secondary/70 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-primary/55 to-primary/85 transition-all group-hover:from-primary/70 group-hover:to-primary"
                            style={{ width: `${Math.max(4, Math.round((g.count / genreDist[0].count) * 100))}%` }}
                          />
                        </div>
                        <span className="text-xs text-muted-foreground w-8 text-right tabular-nums">{g.count}</span>
                      </button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </section>
        )}

        {/* Activity */}
        {watchHistory.length > 0 && (
          <section className="space-y-3">
            <CategoryHeader title="Activity" />
            <Card>
              <ChartCardHeader
                icon={Activity}
                title={period === 'all' ? 'Watch Activity by Year' : `Watch Activity ${period}`}
                tone="teal"
              />
              <CardContent>
                <ResponsiveContainer width="100%" height={150}>
                  <BarChart
                    data={timelineData}
                    margin={{ top: 4, right: 4, left: -20, bottom: 0 }}
                    className="cursor-pointer"
                    onClick={(e: { activePayload?: Array<{ payload?: { label?: string; count?: number } }> }) => {
                      const data = e?.activePayload?.[0]?.payload
                      if (!data?.label || !data.count) return
                      if (period === 'all') {
                        const year = parseInt(data.label, 10)
                        if (Number.isNaN(year)) return
                        navigate(`/log?year=${year}`)
                      } else {
                        const monthIdx = MONTHS.indexOf(data.label)
                        if (monthIdx < 0) return
                        const y = period
                        const mm = String(monthIdx + 1).padStart(2, '0')
                        const lastDay = new Date(y, monthIdx + 1, 0).getDate()
                        const dd = String(lastDay).padStart(2, '0')
                        navigate(`/log?dateFrom=${y}-${mm}-01&dateTo=${y}-${mm}-${dd}`)
                      }
                    }}
                  >
                    <defs>
                      <linearGradient id="activityBarFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={COLORS.teal} stopOpacity={0.95} />
                        <stop offset="100%" stopColor={COLORS.teal} stopOpacity={0.55} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: COLORS.muted }} />
                    <YAxis tick={{ fontSize: 10, fill: COLORS.muted }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      labelStyle={TOOLTIP_LABEL_STYLE}
                      itemStyle={TOOLTIP_ITEM_STYLE}
                      cursor={cursorFill('176 53% 55%')}
                    />
                    <Bar dataKey="count" name="Log entries" fill="url(#activityBarFill)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            {periodHistory.length > 0 && (
              <Card>
                <ChartCardHeader
                  icon={Flame}
                  title="Watch Frequency"
                  tone="primary"
                  subtitle={period === 'all' ? 'Log entries per day, all time' : `Log entries per day in ${period}`}
                />
                <CardContent>
                  <WatchHeatmap data={heatmapData} year={period} />
                </CardContent>
              </Card>
            )}
          </section>
        )}

        {/* Top picks */}
        {(mostWatched.length > 0 || rated.length > 0) && (
        <section className="space-y-3">
          <CategoryHeader title="Top picks" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {mostWatchedMovies.length > 0 && (
            <Card>
              <ChartCardHeader
                icon={Film}
                title="Most Watched Movies"
                tone="primary"
                actions={
                  <>
                    <SortToggle
                      value={movieSort}
                      options={[{ value: 'plays', label: 'Plays' }, { value: 'time', label: 'Time' }]}
                      onChange={setMovieSort}
                    />
                    <SeeMoreButton
                      onClick={() => navigate(buildLogUrl({ mediaFilter: 'movie' }))}
                    />
                  </>
                }
              />
              <CardContent className="p-0">
                {mostWatchedMovies.map(({ entry: e, count, minutes }, i) => (
                  <LeaderboardRow
                    key={e.id}
                    rank={i}
                    entry={e}
                    subtitle={e.releaseYear ? String(e.releaseYear) : undefined}
                    badge={
                      <MetricBadge tone="primary" icon={Film}>
                        {movieSort === 'time' ? fmtRuntime(minutes) || '0m' : `${count} ${count === 1 ? 'play' : 'plays'}`}
                      </MetricBadge>
                    }
                    onClick={() => navigate(`/detail/${e.mediaType}/${e.tmdbId}`, { state: { backLabel: 'Stats' } })}
                  />
                ))}
              </CardContent>
            </Card>
          )}

          {mostWatchedShows.length > 0 && (
            <Card>
              <ChartCardHeader
                icon={Tv}
                title="Most Watched Shows"
                tone="teal"
                actions={
                  <>
                    <SortToggle
                      value={showSort}
                      options={[{ value: 'episodes', label: 'Episodes' }, { value: 'time', label: 'Time' }]}
                      onChange={setShowSort}
                    />
                    <SeeMoreButton
                      onClick={() => navigate(buildLogUrl({ mediaFilter: 'episode' }))}
                    />
                  </>
                }
              />
              <CardContent className="p-0">
                {mostWatchedShows.map(({ entry: e, count, minutes }, i) => (
                  <LeaderboardRow
                    key={e.id}
                    rank={i}
                    entry={e}
                    subtitle={e.releaseYear ? String(e.releaseYear) : undefined}
                    badge={
                      <MetricBadge tone="teal" icon={Tv}>
                        {showSort === 'time' ? fmtRuntime(minutes) || '0m' : `${count} ep`}
                      </MetricBadge>
                    }
                    onClick={() => navigate(`/detail/${e.mediaType}/${e.tmdbId}`, { state: { backLabel: 'Stats' } })}
                  />
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Top rated */}
        {rated.some(r => r.kind !== 'seasons') && (
          <Card>
            <ChartCardHeader
              icon={Star}
              title="Highest Rated"
              tone="warning"
              actions={
                <>
                  <SortToggle
                    value={topRatedKind}
                    options={[
                      { value: 'all', label: 'All' },
                      { value: 'movies', label: 'Movies' },
                      { value: 'tv', label: 'TV' },
                      { value: 'episodes', label: 'Episodes' }
                    ]}
                    onChange={setTopRatedKind}
                  />
                  <SeeMoreButton
                    onClick={() => navigate(buildLogUrl({
                      sortOrder: 'rating_desc',
                      mediaFilter: { all: 'all', movies: 'movie', tv: 'tv', episodes: 'episode' }[topRatedKind],
                    }))}
                  />
                </>
              }
            />
            <CardContent className="p-0">
              {topRated.length === 0 ? (
                <p className="px-4 py-6 text-xs text-muted-foreground text-center">
                  No rated {topRatedKind === 'all' ? 'entries' : topRatedKind} yet in this period.
                </p>
              ) : (
                topRated.map(({ entry: e, rating, episodeKey }, i) => {
                  // The library doesn't store episode titles, plays do.
                  const epName = episodeKey && playsOf(watchHistory, `${e.id}::${episodeKey}`)
                    .find(h => h.episodeTitle)?.episodeTitle?.replace(/^S\d+E\d+:?\s*/, '')
                  return (
                    <LeaderboardRow
                      key={`${e.id}::${episodeKey ?? ''}`}
                      rank={i}
                      entry={e}
                      subtitle={
                        episodeKey ? (
                          <>
                            <span className="font-mono text-info">{episodeLabel(episodeKey)}</span>
                            {epName && <span className="truncate">{epName}</span>}
                            <MediaTypeTag mediaType={e.mediaType} />
                          </>
                        ) : (
                          <>
                            {e.releaseYear != null && <span className="tabular-nums">{e.releaseYear}</span>}
                            <MediaTypeTag mediaType={e.mediaType} />
                          </>
                        )
                      }
                      badge={
                        <MetricBadge tone="warning" icon={Star} iconFilled>
                          {fmtRating(rating, settings.ratingSystem)}
                        </MetricBadge>
                      }
                      onClick={() => {
                        if (episodeKey) {
                          navigate(`/log?episodeKey=${episodeKey}&mediaId=${e.id}`)
                        } else {
                          navigate(`/detail/${e.mediaType}/${e.tmdbId}`, { state: { backLabel: 'Stats' } })
                        }
                      }}
                    />
                  )
                })
              )}
            </CardContent>
          </Card>
        )}
        </section>
        )}
      </div>
    </ScrollArea>
  )
}

function buildHeatmapGrid(
  startDate: Date,
  endDate: Date,
  data: Record<string, number>,
  allYears: boolean
): { weeks: Array<Array<{ date: string; count: number } | null>>; labels: Record<number, string> } {
  const startPadded = new Date(startDate)
  startPadded.setDate(startPadded.getDate() - startPadded.getDay())

  const cells: Array<{ date: string; count: number } | null> = []
  const cursor = new Date(startPadded)
  while (cursor <= endDate) {
    const key = allYears ? dayKey(cursor).slice(5) : dayKey(cursor)
    cells.push(cursor >= startDate ? { date: key, count: data[key] ?? 0 } : null)
    cursor.setDate(cursor.getDate() + 1)
  }
  while (cells.length % 7 !== 0) cells.push(null)

  const weeks: Array<Array<{ date: string; count: number } | null>> = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))

  return { weeks, labels: buildMonthLabels(weeks) }
}

function buildMonthLabels(
  weeks: Array<Array<{ date: string; count: number } | null>>
): Record<number, string> {
  const labels: Record<number, string> = {}
  let lastMonth = -1
  let lastYear = -1
  let lastLabelWi = -Infinity
  weeks.forEach((week, wi) => {
    // Prefer the cell where day === 1 (true month start); fall back to first real cell.
    let labelCell: { date: string; count: number } | null = null
    for (const cell of week) {
      if (!cell) continue
      if (!labelCell) labelCell = cell
      if (parseCellDate(cell.date).getDate() === 1) {
        labelCell = cell
        break
      }
    }
    if (!labelCell) return
    const d = parseCellDate(labelCell.date)
    const m = d.getMonth()
    const y = d.getFullYear()
    if (m === lastMonth && y === lastYear) return
    // Skip labels that would crowd the previous one (e.g. partial weeks at year edges).
    if (wi - lastLabelWi < 2) {
      lastMonth = m
      lastYear = y
      return
    }
    labels[wi] = MONTHS[m]
    lastMonth = m
    lastYear = y
    lastLabelWi = wi
  })
  return labels
}

function HeatmapGrid({
  weeks, labels, maxCount, setTooltip, onDayClick
}: {
  weeks: Array<Array<{ date: string; count: number } | null>>
  labels: Record<number, string>
  maxCount: number
  setTooltip: (t: { date: string; count: number; x: number; y: number } | null) => void
  onDayClick: (day: { date: string; count: number }) => void
}) {
  const getCellClass = (count: number): string => {
    if (count === 0) return 'bg-secondary/60'
    const ratio = count / maxCount
    if (ratio < 0.25) return 'bg-primary/30'
    if (ratio < 0.5) return 'bg-primary/55'
    if (ratio < 0.75) return 'bg-primary/75'
    return 'bg-primary'
  }

  const dayLetters: Record<number, string> = { 1: 'Mon', 3: 'Wed', 5: 'Fri' }

  return (
    <div className="overflow-x-auto">
      <div className="min-w-max">
        <div className="relative h-3.5 mb-1.5 ml-8" style={{ width: `${weeks.length * 14 - 2}px` }}>
          {weeks.map((_, wi) => labels[wi] ? (
            <span
              key={wi}
              className="absolute top-0 text-[10px] leading-none text-muted-foreground whitespace-nowrap font-medium"
              style={{ left: `${wi * 14}px` }}
            >
              {labels[wi]}
            </span>
          ) : null)}
        </div>
        <div className="flex gap-1.5">
          <div className="flex flex-col gap-0.5 mr-0.5">
            {[0, 1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="h-3 w-6 text-[9px] text-muted-foreground flex items-center justify-end pr-1 leading-none tabular-nums">
                {dayLetters[i] ?? ''}
              </div>
            ))}
          </div>
          <div className="flex gap-0.5">
            {weeks.map((week, wi) => (
              <div key={wi} className="flex flex-col gap-0.5">
                {week.map((day, di) => (
                  <div
                    key={di}
                    className={cn(
                      'h-3 w-3 rounded-sm transition-opacity',
                      day ? getCellClass(day.count) : 'bg-transparent',
                      day?.count ? 'cursor-pointer hover:ring-1 hover:ring-primary/60 hover:ring-offset-[1px] hover:ring-offset-background' : ''
                    )}
                    onMouseEnter={day ? (e) => {
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                      setTooltip({ date: day.date, count: day.count, x: rect.left + rect.width / 2, y: rect.top })
                    } : undefined}
                    onMouseLeave={() => setTooltip(null)}
                    onClick={day?.count ? () => onDayClick(day) : undefined}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1.5 mt-2 ml-8">
          <span className="text-[9px] text-muted-foreground">Less</span>
          {(['bg-secondary/60', 'bg-primary/30', 'bg-primary/55', 'bg-primary/75', 'bg-primary'] as const).map((cls, i) => (
            <div key={i} className={cn('h-3 w-3 rounded-sm', cls)} />
          ))}
          <span className="text-[9px] text-muted-foreground">More</span>
        </div>
      </div>
    </div>
  )
}

function WatchHeatmap({
  data, year
}: {
  data: Record<string, number>
  year: number | 'all'
}) {
  const navigate = useNavigate()
  const [tooltip, setTooltip] = useState<{ date: string; count: number; x: number; y: number } | null>(null)

  const maxCount = Math.max(...Object.values(data), 1)

  const { weeks, labels } = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    if (year === 'all') {
      // Use 2024 (leap year) as reference so Feb 29 appears
      return buildHeatmapGrid(new Date(2024, 0, 1), new Date(2024, 11, 31), data, true)
    }

    const startDate = new Date(year, 0, 1)
    const endDate = year === today.getFullYear() ? today : new Date(year, 11, 31)
    return buildHeatmapGrid(startDate, endDate, data, false)
  }, [data, year])

  const fmtTooltipDate = (dateStr: string) => parseCellDate(dateStr).toLocaleDateString('en-US', year === 'all'
    ? { month: 'long', day: 'numeric' }
    : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <>
      <HeatmapGrid
        weeks={weeks}
        labels={labels}
        maxCount={maxCount}
        setTooltip={setTooltip}
        onDayClick={(day) => navigate(`/log?${year === 'all' ? 'monthDay' : 'date'}=${day.date}`)}
      />
      {tooltip && ReactDOM.createPortal(
        <div
          className="pointer-events-none fixed z-[9999] -translate-x-1/2 -translate-y-full rounded-lg border border-border bg-card px-3 py-2 shadow-lg shadow-black/40"
          style={{ left: tooltip.x, top: tooltip.y - 8 }}
        >
          <p className="text-xs font-semibold text-foreground leading-tight">{fmtTooltipDate(tooltip.date)}</p>
          <p className="text-[11px] text-muted-foreground mt-1 leading-tight">
            {tooltip.count === 0
              ? 'No entries'
              : `${tooltip.count} entr${tooltip.count === 1 ? 'y' : 'ies'}${year === 'all' ? ' across all years' : ''}`}
          </p>
          {tooltip.count > 0 && (
            <p className="text-[10px] text-primary mt-1 leading-tight font-medium">
              {year === 'all' ? 'Click to view all watches' : 'Click to view log'}
            </p>
          )}
        </div>,
        document.body
      )}
    </>
  )
}

type StatTone = 'primary' | 'teal' | 'warning' | 'success' | 'info'

const TONE_STYLES: Record<StatTone, { text: string; bg: string; bgHover: string; ring: string }> = {
  primary: { text: 'text-primary', bg: 'bg-primary/10', bgHover: 'group-hover:bg-primary/20', ring: 'group-hover:ring-primary/20' },
  teal:    { text: 'text-teal',    bg: 'bg-teal/10',    bgHover: 'group-hover:bg-teal/20',    ring: 'group-hover:ring-teal/20' },
  warning: { text: 'text-warning', bg: 'bg-warning/15', bgHover: 'group-hover:bg-warning/25', ring: 'group-hover:ring-warning/20' },
  success: { text: 'text-success', bg: 'bg-success/10', bgHover: 'group-hover:bg-success/20', ring: 'group-hover:ring-success/20' },
  info:    { text: 'text-info',    bg: 'bg-info/10',    bgHover: 'group-hover:bg-info/20',    ring: 'group-hover:ring-info/20' },
}

function StatBox({
  icon: Icon, label, value, valueStr, tone
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value?: number
  valueStr?: string
  tone: StatTone
}) {
  const t = TONE_STYLES[tone]
  return (
    <div className="group relative flex flex-col gap-3 rounded-xl bg-card p-4 border border-border/50 transition-colors duration-200 hover:border-border hover:bg-card/60">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10.5px] uppercase tracking-wider text-muted-foreground font-semibold truncate">{label}</p>
        <div className={cn('flex h-7 w-7 items-center justify-center rounded-lg flex-shrink-0 transition-colors duration-200', t.bg, t.bgHover)}>
          <Icon className={cn('h-3.5 w-3.5', t.text)} />
        </div>
      </div>
      <p className={cn('text-2xl font-bold tabular-nums leading-none', t.text)}>
        {valueStr ?? value?.toLocaleString() ?? '0'}
      </p>
    </div>
  )
}

function ChartCardHeader({
  icon: Icon,
  title,
  subtitle,
  tone,
  actions
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  subtitle?: string
  tone: StatTone
  actions?: React.ReactNode
}) {
  const t = TONE_STYLES[tone]
  return (
    <CardHeader className="pb-2 flex flex-row items-center justify-between gap-3 space-y-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className={cn('flex h-7 w-7 items-center justify-center rounded-lg flex-shrink-0', t.bg)}>
          <Icon className={cn('h-3.5 w-3.5', t.text)} />
        </div>
        <div className="min-w-0">
          <CardTitle className="text-sm leading-tight truncate">{title}</CardTitle>
          {subtitle && (
            <p className="text-[11px] text-muted-foreground mt-1 leading-tight truncate">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 flex-shrink-0">{actions}</div>}
    </CardHeader>
  )
}

function SortToggle<T extends string>({
  value, options, onChange
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="flex bg-secondary/60 rounded-md p-0.5 gap-0.5 border border-border/40">
      {options.map(opt => (
        <button
          key={opt.value}
          onClick={() => onChange(opt.value)}
          aria-pressed={value === opt.value}
          className={cn(
            'px-2 py-0.5 text-[10px] rounded-sm cursor-pointer transition-colors whitespace-nowrap',
            value === opt.value
              ? 'bg-card text-foreground shadow-sm ring-1 ring-border/60'
              : 'text-muted-foreground hover:text-foreground hover:bg-card/40'
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

function SeeMoreButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-6 text-xs px-2 text-muted-foreground gap-1"
      onClick={onClick}
    >
      See more <ArrowRight className="h-3 w-3" />
    </Button>
  )
}

function MetricBadge({
  tone, icon: Icon, iconFilled = false, children
}: {
  tone: StatTone
  icon: React.ComponentType<{ className?: string }>
  iconFilled?: boolean
  children: React.ReactNode
}) {
  const t = TONE_STYLES[tone]
  return (
    <div className={cn(
      'flex items-center gap-1 flex-shrink-0 rounded-md px-2 py-1 transition-colors',
      t.bg,
      t.bgHover
    )}>
      <Icon className={cn('h-3 w-3', t.text, iconFilled && 'fill-current')} />
      <span className={cn('text-xs font-semibold tabular-nums', t.text)}>{children}</span>
    </div>
  )
}

function RankBadge({ rank }: { rank: number }) {
  if (rank < 3) {
    return (
      <span className={cn(
        'flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold flex-shrink-0 tabular-nums',
        rank === 0 ? 'bg-warning/15 text-warning ring-1 ring-warning/25'
        : rank === 1 ? 'bg-muted-foreground/15 text-foreground/80 ring-1 ring-muted-foreground/20'
        : 'bg-amber-500/10 text-amber-500/90 ring-1 ring-amber-500/20'
      )}>{rank + 1}</span>
    )
  }
  return (
    <span className="text-sm font-semibold w-6 text-center flex-shrink-0 tabular-nums text-muted-foreground/50">
      {rank + 1}
    </span>
  )
}

function LeaderboardRow({
  rank, entry, subtitle, badge, onClick
}: {
  rank: number
  entry: LibraryEntry
  subtitle?: React.ReactNode
  badge: React.ReactNode
  onClick: () => void
}) {
  const FallbackIcon = entry.mediaType === 'movie' ? Film : Tv
  return (
    <div
      className="flex items-center gap-3 px-4 py-2.5 cursor-pointer group hover:bg-secondary/40 transition-colors border-b border-border/30 last:border-0"
      onClick={onClick}
    >
      <RankBadge rank={rank} />
      <div className="h-12 w-8 rounded overflow-hidden flex-shrink-0 bg-secondary/50">
        {entry.posterPath ? (
          <img src={posterUrl(entry.posterPath, 'w92')} alt="" className="w-full h-full object-cover group-hover:opacity-80 transition-opacity" />
        ) : (
          <div className="w-full h-full flex items-center justify-center"><FallbackIcon className="h-3 w-3 text-muted-foreground/30" /></div>
        )}
      </div>
      <div className="flex-1 min-w-0">
        {/* The row handles the click; as a button the title can be reached by keyboard. */}
        <button className="block max-w-full text-left text-xs font-medium truncate cursor-pointer group-hover:text-primary transition-colors">
          {entry.title}
        </button>
        {subtitle != null && (
          <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-2 min-w-0">
            {subtitle}
          </div>
        )}
      </div>
      {badge}
    </div>
  )
}

function MediaTypeTag({ mediaType }: { mediaType: LibraryEntry['mediaType'] }) {
  const Icon = mediaType === 'movie' ? Film : Tv
  const label = mediaType === 'movie' ? 'Movie' : mediaType === 'anime' ? 'Anime' : 'TV'
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Icon className="h-3 w-3" />
      <span>{label}</span>
    </span>
  )
}

function CategoryHeader({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-2">
      <h2 className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">{title}</h2>
      <div className="h-px flex-1 bg-border/40" />
    </div>
  )
}
