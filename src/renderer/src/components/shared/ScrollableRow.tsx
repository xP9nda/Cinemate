import { useRef, useState, useEffect, useCallback } from 'react'
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'

interface ScrollableRowProps {
  children: React.ReactNode
  className?: string
  /** Height the arrows are centred on. By default the middle of the cards, without the padding below them. */
  arrowTop?: number | string
}

export function ScrollableRow({ children, className, arrowTop = 'calc(50% - 8px)' }: ScrollableRowProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  const update = useCallback(() => {
    const el = ref.current
    if (!el) return
    setCanLeft(el.scrollLeft > 4)
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
  }, [])

  // After every render: other cards change how far the row scrolls, not its own size.
  useEffect(update)

  useEffect(() => {
    const ro = new ResizeObserver(update)
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [update])

  const arrow = (side: 'left' | 'right', Icon: LucideIcon) => (
    <button
      type="button"
      onClick={() => ref.current?.scrollBy({ left: side === 'left' ? -320 : 320, behavior: 'smooth' })}
      style={{ top: arrowTop }}
      className={cn(
        'absolute -translate-y-1/2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-card border border-border shadow-lg text-foreground hover:bg-secondary transition-colors',
        side === 'left' ? 'left-0 -translate-x-3' : 'right-0 translate-x-3'
      )}
      aria-label={`Scroll ${side}`}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  )

  return (
    <div className="relative min-w-0">
      <div
        ref={ref}
        onScroll={update}
        className={cn('flex gap-3 overflow-x-auto px-1 pt-1 pb-6', className)}
        style={{ scrollbarWidth: 'none' }}
      >
        {children}
      </div>
      {canLeft && arrow('left', ChevronLeft)}
      {canRight && arrow('right', ChevronRight)}
    </div>
  )
}
