import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

interface PosterGridProps<T> {
  items: readonly T[]
  children: (item: T) => React.ReactNode   // the card, with its key
  cardWidth: number                        // Infinity for a list: one item per row
  rowHeight?: number                       // until a row is measured, a poster's when left out
  gap?: number
  stretch?: boolean                        // widen the cards until they fill the row
}

// A ScrollArea can't be told by its style: it only starts to scroll after the first render.
const scrolls = (el: HTMLElement): boolean =>
  'radixScrollAreaViewport' in el.dataset || /auto|scroll/.test(getComputedStyle(el).overflowY)

function scrollerOf(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement
  while (node && !scrolls(node)) node = node.parentElement
  return node
}

/**
 * Grid of poster cards, as many columns as fit, that only mounts the rows near the
 * screen. It scrolls with the nearest scrolling element around it, below whatever else
 * that holds.
 */
export function PosterGrid<T>({ items, children, cardWidth, rowHeight = Math.round(cardWidth * 1.5), gap = 12, stretch }: PosterGridProps<T>) {
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const [{ columns, top }, setLayout] = useState({ columns: 1, top: 0 })

  useLayoutEffect(() => {
    const grid = gridRef.current!
    const scroller = scrollerRef.current = scrollerOf(grid)
    if (!scroller) return
    virtualizer.scrollOffset = scroller.scrollTop   // it starts at 0, and would take the page along
    const measure = (): void => {
      const columns = Math.max(1, Math.floor((grid.clientWidth + gap) / (cardWidth + gap)))
      const top = Math.round(grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop)
      setLayout((prev) => prev.columns === columns && prev.top === top ? prev : { columns, top })
    }
    measure()
    // Watch everything in the scroller: text unfolding above the grid moves it down.
    const observer = new ResizeObserver(measure)
    observer.observe(scroller.firstElementChild!)
    return () => observer.disconnect()
  }, [cardWidth, gap])

  const virtualizer = useVirtualizer({
    count: Math.ceil(items.length / columns),
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => rowHeight,
    gap,
    overscan: 3,
    scrollMargin: top,
  })
  // Cards move to other rows, so the heights measured so far no longer apply.
  useEffect(() => { virtualizer.measure() }, [columns])

  return (
    <div ref={gridRef} style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
      {virtualizer.getVirtualItems().map((row) => (
        <div
          key={row.key}
          data-index={row.index}
          ref={virtualizer.measureElement}
          style={{
            position: 'absolute',
            top: row.start - top,
            left: 0,
            right: 0,
            display: 'grid',
            gridTemplateColumns: `repeat(${columns}, ${stretch ? 'minmax(0, 1fr)' : `${cardWidth}px`})`,
            gap,
          }}
        >
          {items.slice(row.index * columns, (row.index + 1) * columns).map((item) => children(item))}
        </div>
      ))}
    </div>
  )
}
