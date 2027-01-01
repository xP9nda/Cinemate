import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Search, Settings } from 'lucide-react'
import { useStore } from '../../lib/store'
import { SIDEBAR_NAV_ITEMS } from '../../lib/sidebarNav'
import { cn, mediaLabel, posterUrl } from '../../lib/utils'
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'

const PAGES = [...SIDEBAR_NAV_ITEMS, { key: 'settings', to: '/settings', icon: Settings, label: 'Settings' }]
const MAX_TITLES = 8

/** Ctrl+K: type part of a name to open a page of the app or a title in the library. */
export function QuickJump() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return
      e.preventDefault()
      // Not on top of a form that is being filled in.
      if (!document.querySelector('[role=dialog]')) setOpen(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent hideClose aria-describedby={undefined} className="gap-2 p-3">
        <DialogTitle className="sr-only">Jump to a page or title</DialogTitle>
        <JumpList onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

function JumpList({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const library = useStore(s => s.library)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const options = useMemo(() => {
    const q = query.trim().toLowerCase()
    const pages = PAGES.filter((p) => p.label.toLowerCase().includes(q))
      .map(({ to, icon: Icon, label }) => ({ to, label, detail: 'Page', image: <Icon className="h-4 w-4 text-muted-foreground" /> }))
    if (!q) return pages
    const starts = (title: string): number => Number(title.toLowerCase().startsWith(q))
    const titles = Object.values(library)
      .filter((e) => e.title.toLowerCase().includes(q))
      .sort((a, b) => starts(b.title) - starts(a.title) || a.title.localeCompare(b.title))
      .slice(0, MAX_TITLES)
      .map((e) => ({
        to: `/detail/${e.mediaType}/${e.tmdbId}`,
        label: e.title,
        detail: [mediaLabel(e.mediaType), e.releaseYear].filter(Boolean).join(', '),
        image: e.posterPath && <img src={posterUrl(e.posterPath, 'w92')} alt="" className="h-9 w-6 rounded object-cover" />,
      }))
    return [...titles, ...pages]
  }, [query, library])

  const go = (to: string): void => {
    onDone()
    if (to === pathname) return
    // The page being left: one of the app's own, or a title, person or list by its heading.
    const backLabel = PAGES.find((p) => p.to === pathname)?.label ?? document.querySelector('main h1')?.textContent
    navigate(to, { state: { backLabel } })
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step && options.length > 0) {
      e.preventDefault()
      const next = (active + step + options.length) % options.length
      setActive(next)
      document.getElementById(`jump-${next}`)?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && options[active]) {
      e.preventDefault()
      go(options[active].to)
    }
  }

  return (
    <>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        <Input
          autoFocus
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls="jump-options"
          aria-activedescendant={options[active] && `jump-${active}`}
          aria-label="Jump to a page or title"
          placeholder="Jump to a page or a title in your library..."
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0) }}
          onKeyDown={onKeyDown}
          className="h-10 pl-9"
        />
      </div>
      <div id="jump-options" role="listbox" aria-label="Pages and titles" className="max-h-96 overflow-y-auto">
        {options.map(({ to, label, detail, image }, i) => (
          <div
            key={to}
            id={`jump-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseMove={() => setActive(i)}
            onClick={() => go(to)}
            className={cn('flex min-h-10 items-center gap-3 rounded-lg px-3 py-1 text-sm cursor-pointer', i === active && 'bg-primary/15 text-primary')}
          >
            <span className="flex w-6 flex-shrink-0 justify-center">{image}</span>
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className="flex-shrink-0 text-xs text-muted-foreground">{detail}</span>
          </div>
        ))}
      </div>
      {options.length === 0 && <p role="status" className="p-3 text-sm text-muted-foreground">Nothing in your library matches "{query.trim()}".</p>}
    </>
  )
}
