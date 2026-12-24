import { Button } from '../ui/button'

/** Loads the next page of results, or a failed one again. Nothing once all are there. */
export function LoadMore({ pages: { page, totalPages, loading, error, more } }: {
  pages: { page: number; totalPages: number; loading: boolean; error: string | null; more: () => void }
}) {
  if (page >= totalPages && !loading && !error) return null
  return (
    <div className="flex flex-col items-center gap-2 pt-4">
      {error && page > 0 && <p className="text-xs text-muted-foreground">{error}</p>}
      <Button variant="outline" onClick={more} aria-busy={loading}>
        {loading ? 'Loading...' : error ? 'Try Again' : 'Load More'}
      </Button>
    </div>
  )
}
