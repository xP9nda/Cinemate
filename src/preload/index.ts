import { contextBridge, ipcRenderer, webFrame } from 'electron'

// Auto-updater event contract, shared by src/main/updater.ts and the renderer.
export type UpdaterEvent =
  | { type: 'checking' }
  | { type: 'available'; version: string; portable: boolean }
  | { type: 'not-available' }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; version: string }
  | { type: 'error'; message: string }

export type Theme = 'dark' | 'ash' | 'charcoal' | 'black' | 'light' | 'system'

const argument = (name: string): string | undefined =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)

const api = {
  meta: {
    // As saved when the window opened.
    theme: (argument('theme') ?? 'dark') as Theme,
    setTheme: (theme: Theme) => ipcRenderer.invoke('meta:setTheme', theme)
  },
  shell: {
    openDataFolder: () => ipcRenderer.invoke('shell:openDataFolder')
  },
  app: {
    // Chromium remembers it for the next start.
    getZoom: () => webFrame.getZoomFactor(),
    setZoom: (factor: number) => webFrame.setZoomFactor(factor),
    // The computer's country, two letters. Empty when Windows doesn't say.
    country: argument('country') ?? '',
    onFlushPending: (cb: () => void) => {
      const handler = (): void => cb()
      ipcRenderer.on('app:flush-pending', handler)
      return () => ipcRenderer.removeListener('app:flush-pending', handler)
    },
    flushComplete: () => ipcRenderer.send('app:flush-complete')
  },
  updater: {
    check: (): Promise<void> => ipcRenderer.invoke('updater:check'),
    install: (): Promise<void> => ipcRenderer.invoke('updater:install'),
    openReleasePage: (): Promise<void> => ipcRenderer.invoke('updater:openReleasePage'),
    onEvent: (cb: (event: UpdaterEvent) => void) => {
      const handler = (_: Electron.IpcRendererEvent, event: UpdaterEvent): void => cb(event)
      ipcRenderer.on('updater:event', handler)
      return () => ipcRenderer.removeListener('updater:event', handler)
    }
  },
  storage: {
    getDataDir: (): Promise<string> => ipcRenderer.invoke('storage:getDataDir'),
    migrateDataDir: (dir: string): Promise<void> => ipcRenderer.invoke('storage:migrateDataDir', dir),
    readFile: (filename: string): Promise<string | null> => ipcRenderer.invoke('storage:readFile', filename),
    writeFile: (filename: string, content: string): Promise<void> => ipcRenderer.invoke('storage:writeFile', filename, content),
    listDir: (subdir: string): Promise<Array<{ name: string; isDir: boolean }>> => ipcRenderer.invoke('storage:listDir', subdir),
    deleteFile: (filename: string): Promise<void> => ipcRenderer.invoke('storage:deleteFile', filename),
    deleteDir: (subdir: string): Promise<void> => ipcRenderer.invoke('storage:deleteDir', subdir),
    pruneCache: (maxAgeMs: number): Promise<void> => ipcRenderer.invoke('storage:pruneCache', maxAgeMs),
    deleteDataDir: (): Promise<void> => ipcRenderer.invoke('storage:deleteDataDir')
  }
}

contextBridge.exposeInMainWorld('electron', api)

export type ElectronAPI = typeof api
