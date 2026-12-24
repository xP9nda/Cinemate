import { useCallback, useEffect, useRef, useState } from 'react'

interface Result { id: number; media_type: string }

export type FetchPage<T extends Result> = (page: number) => Promise<{ results: T[]; total_pages: number }>

export interface Pages<T extends Result> {
  items: T[]
  page: number               // the last one loaded, 0 until the first is there
  totalPages: number
  loading: boolean
  error: string | null
  more: () => void           // load the next page, or try a failed one again
}

const NOTHING = { items: [], page: 0, totalPages: 0, loading: false, error: null }
const LAST_PAGE = 500        // TMDb refuses any page after it
const keyOf = (r: Result): string => `${r.media_type}:${r.id}`

/**
 * Results from TMDb, a page at a time. Starts over whenever `fetchPage` changes, and
 * then drops the answers to earlier requests; null loads nothing.
 */
export function usePages<T extends Result>(fetchPage: FetchPage<T> | null): Pages<T> {
  const [state, setState] = useState<Omit<Pages<T>, 'more'>>(NOTHING)
  const request = useRef(0)

  const load = useCallback(async (page: number) => {
    const id = ++request.current
    if (!fetchPage) { setState(NOTHING); return }
    setState((s) => ({ ...(page === 1 ? NOTHING : s), loading: true, error: null }))
    try {
      const data = await fetchPage(page)
      if (id !== request.current) return
      setState(({ items }) => {
        // TMDb's order shifts between requests, so a title can come up on two pages.
        const known = new Set(items.map(keyOf))
        return {
          items: [...items, ...data.results.filter((r) => !known.has(keyOf(r)))],
          page, totalPages: Math.min(data.total_pages, LAST_PAGE), loading: false, error: null,
        }
      })
    } catch (e) {
      if (id === request.current) setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) }))
    }
  }, [fetchPage])

  useEffect(() => {
    void load(1)
    return () => { request.current++ }
  }, [load])

  return { ...state, more: () => { if (!state.loading) void load(state.page + 1) } }
}
