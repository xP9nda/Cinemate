import { useEffect, useRef, useState } from 'react'
import { Button } from '../ui/button'

const PART = 50   // how many more items of a list in memory to draw at a time

/** The end of a list: calls `onNear` when it is less than a screen away. */
function ListEnd({ onNear }: { onNear: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  // After every render: an observer only reports changes, and the end can still be near after a part was added.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) onNear() },
      { scrollMargin: '100%' } as IntersectionObserverInit   // TypeScript doesn't know this option yet
    )
    observer.observe(ref.current!)
    return () => observer.disconnect()
  })
  return <div ref={ref} />
}

/**
 * How many items of a list in memory to draw, and what to put after them: it draws more as the
 * end comes near. Starts over when `list` changes, which names what is listed and in what order.
 */
export function useVisibleCount(total: number, list: string): [number, React.ReactNode] {
  const [drawn, setDrawn] = useState({ list, count: PART })
  if (drawn.list !== list) setDrawn({ list, count: PART })
  const { count } = drawn
  return [count, count < total && <ListEnd onNear={() => setDrawn({ list, count: count + PART })} />]
}

/**
 * Goes after results from TMDb, `shown` of which are on screen: loads the next page as the end
 * comes near. Leaves it to the user after an error, and after 3 pages in a row without anything
 * to show, because a filter can hide everything on all 500.
 */
export function LoadMore({ pages: { page, totalPages, loading, error, more }, shown }: {
  pages: { page: number; totalPages: number; loading: boolean; error: string | null; more: () => void }
  shown: number
}) {
  const [lastNew, setLastNew] = useState({ page: shown > 0 ? page : 0, shown })   // the page that last showed something
  if (lastNew.shown !== shown) setLastNew({ page, shown })
  if (page >= totalPages && !loading && !error) return null
  return (
    <div className="flex flex-col items-center gap-2 pt-4">
      {error && page > 0 && <p className="text-xs text-muted-foreground">{error}</p>}
      {loading ? (
        <p className="text-xs text-muted-foreground">Loading...</p>
      ) : error || page - lastNew.page >= 3 ? (
        <Button variant="outline" onClick={() => { setLastNew({ page, shown }); more() }}>
          {error ? 'Try Again' : 'Load More'}
        </Button>
      ) : (
        <ListEnd onNear={more} />
      )}
    </div>
  )
}
