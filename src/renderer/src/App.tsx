import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import iconUrl from './assets/icon.svg'
import { Button } from './components/ui/button'
import { TooltipProvider } from './components/ui/tooltip'
import { Layout } from './components/layout/Layout'
import { TitleBar } from './components/layout/TitleBar'
import { Home } from './views/Home'
import { Search } from './views/Search'
import { Detail } from './views/Detail'
import { Library } from './views/Library'
import { Log } from './views/Log'
import { Stats } from './views/Stats'
import { Discover } from './views/Discover'
import { ComingUp } from './views/ComingUp'
import { Lists } from './views/Lists'
import { ListDetail } from './views/ListDetail'
import { Settings } from './views/Settings'
import { Person } from './views/Person'
import { Collection } from './views/Collection'
import { Donate } from './views/Donate'
import { SetupWizard } from './components/SetupWizard'
import { useStore } from './lib/store'
import { applyTheme } from './lib/theme'
import { initUpdaterBridge } from './lib/updater'

export function App() {
  const init = useStore(s => s.init)
  const settingsLoaded = useStore(s => s.settingsLoaded)
  const theme = useStore(s => s.settings.theme)
  const setupComplete = useStore(s => s.settings.setupComplete)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoadError(null)
    init().catch((err) => {
      console.error('Loading the data failed:', err)
      setLoadError(err instanceof Error ? err.message : String(err))
    })
  }, [init])

  useEffect(() => {
    load()
    initUpdaterBridge()
  }, [load])

  // The "System" theme follows the computer's, also when that changes later.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      const { theme, accentColor } = useStore.getState().settings
      applyTheme(theme, accentColor)
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  if (!settingsLoaded) {
    return (
      <div className="flex h-full flex-col bg-background">
        <TitleBar />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <img src={iconUrl} width={40} height={40} alt="" draggable={false} />
          {loadError === null ? (
            <Loader2 className="h-5 w-5 text-muted-foreground animate-spin" />
          ) : (
            <>
              <h1 className="font-semibold">Your data could not be opened</h1>
              <p role="alert" className="max-w-md text-sm text-muted-foreground">
                {loadError} Nothing has been changed. If trying again doesn't help, put back an older copy of the file, or move it out of the folder to start without it.
              </p>
              <div className="flex gap-2 pt-1">
                <Button onClick={load}>Try Again</Button>
                <Button variant="outline" onClick={() => window.electron.shell.openDataFolder()}>Open Data Folder</Button>
              </div>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <TooltipProvider delayDuration={300}>
      {setupComplete ? (
        <HashRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<Home />} />
              <Route path="/search" element={<Search />} />
              <Route path="/detail/:type/:id" element={<Detail />} />
              <Route path="/library" element={<Library />} />
              <Route path="/log" element={<Log />} />
              <Route path="/stats" element={<Stats />} />
              <Route path="/discover" element={<Discover />} />
              <Route path="/upcoming" element={<ComingUp />} />
              <Route path="/lists" element={<Lists />} />
              <Route path="/lists/:id" element={<ListDetail />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/donate" element={<Donate />} />
              <Route path="/person/:id" element={<Person />} />
              <Route path="/collection" element={<Collection />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </HashRouter>
      ) : (
        <SetupWizard />
      )}
      <Toaster
        position="bottom-right"
        theme={theme === 'light' || theme === 'system' ? theme : 'dark'}
        toastOptions={{
          style: {
            background: 'hsl(var(--popover))',
            border: '1px solid hsl(var(--border))',
            color: 'hsl(var(--popover-foreground))'
          },
          actionButtonStyle: {
            background: 'hsl(var(--primary))',
            color: 'hsl(var(--primary-foreground))'
          },
          cancelButtonStyle: {
            background: 'hsl(var(--muted))',
            color: 'hsl(var(--muted-foreground))'
          }
        }}
      />
    </TooltipProvider>
  )
}
