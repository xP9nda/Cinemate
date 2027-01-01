import { useEffect, useRef } from 'react'
import { Outlet, useLocation, useNavigationType } from 'react-router-dom'
import { TitleBar } from './TitleBar'
import { Sidebar } from './Sidebar'
import { QuickJump } from './QuickJump'

const scrolledTo = new Map<string, number>()   // by history entry

/** Going back to a page returns to where it was scrolled to, as soon as that much of it is there. */
function useScrollMemory(mainRef: React.RefObject<HTMLElement>): void {
  const { key } = useLocation()
  const goingBack = useNavigationType() === 'POP'

  useEffect(() => {
    const main = mainRef.current!
    const isPage = (el: Element): boolean => el.clientHeight > main.clientHeight / 2   // and not a list inside it
    const top = (goingBack && scrolledTo.get(key)) || 0
    const giveUp = performance.now() + 3000
    let frame = 0
    const restore = (): void => {
      const page = [...main.querySelectorAll('*')].find((el) => isPage(el) && /auto|scroll/.test(getComputedStyle(el).overflowY))
      page?.scrollTo(0, top)
      if ((page?.scrollTop ?? 0) < top - 1 && performance.now() < giveUp) frame = requestAnimationFrame(restore)
    }
    if (top) restore()

    const listening = new AbortController()
    const { signal } = listening
    main.addEventListener('scroll', ({ target }) => {
      if (isPage(target as Element)) scrolledTo.set(key, (target as Element).scrollTop)
    }, { capture: true, signal })
    const stop = (): void => cancelAnimationFrame(frame)
    for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, stop, { signal })
    return () => { listening.abort(); stop() }
  }, [key])
}

export function Layout() {
  const mainRef = useRef<HTMLElement>(null)
  useScrollMemory(mainRef)
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TitleBar />
      <QuickJump />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <main ref={mainRef} className="flex-1 overflow-hidden min-w-0" id="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
