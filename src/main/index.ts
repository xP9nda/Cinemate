import { app, shell, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { join, dirname, resolve, sep, isAbsolute } from 'path'
import { mkdirSync, existsSync, readFileSync, writeFileSync, readdirSync, copyFileSync, rmSync, rmdirSync, renameSync, openSync, fsyncSync, closeSync } from 'fs'
import { readdir, stat, unlink } from 'fs/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import type { Theme } from '../preload'
import { initUpdater, checkForUpdatesOnStartup } from './updater'

// Every copy of the app keeps the whole library in memory, so a second one would
// save its own outdated version over whatever the first has added since.
const isOnlyCopy = app.requestSingleInstanceLock()
if (!isOnlyCopy) {
  console.error('Cinemate is already running. Close it before starting another copy.')
  app.quit()
}
app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

// ─── File storage ────────────────────────────────────────────────────────────
// The data directory is configurable. Its path is stored in a fixed meta.json
// inside Electron's userData so we always know where to look first.

function metaPath(): string {
  return join(app.getPath('userData'), 'meta.json')
}

interface Meta { dataDir?: string; theme?: Theme }

// Read once: every storage call needs the data folder. A failed read isn't kept, or a
// file that is locked for a moment would hide a moved library until the next start.
let meta: Meta | null = null

function loadMeta(): Meta {
  if (!meta) {
    try { meta = JSON.parse(readFileSync(metaPath(), 'utf-8')) as Meta } catch { return {} }
  }
  return meta
}

function saveMeta(patch: Meta): void {
  const next = { ...loadMeta(), ...patch }
  atomicWriteFile(metaPath(), JSON.stringify(next, null, 2))
  meta = next
}

function getDataDir(): string {
  return loadMeta().dataDir ?? join(app.getPath('userData'), 'data')
}

// Everything Cinemate keeps in its data folder. Moving and resetting touch these
// and nothing else, because the user can point the app at any folder they like.
const DATA_FILES = ['settings.json', 'library.json', 'history.json', 'lists.json', 'collection.json']
const DATA_FOLDERS = ['cache', 'cinemate-backups']
const DATA_ENTRIES = [...DATA_FILES, ...DATA_FOLDERS]

function removeDataFrom(dir: string): void {
  for (const name of DATA_ENTRIES) rmSync(join(dir, name), { recursive: true, force: true })
  try { rmdirSync(dir) } catch { /* holds something else, so it stays */ }
}

// Resolve a renderer-supplied relative path inside the data dir. Throws if the
// path escapes the data dir or is absolute. Returned path is always inside base.
function resolveInside(base: string, relative: string): string {
  if (typeof relative !== 'string' || relative.length === 0) {
    throw new Error('Invalid path')
  }
  if (isAbsolute(relative) || relative.includes('\0')) {
    throw new Error('Invalid path')
  }
  const resolvedBase = resolve(base)
  const resolved = resolve(resolvedBase, relative)
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + sep)) {
    throw new Error('Path escapes data directory')
  }
  return resolved
}

// Atomic write: write to a temp file, fsync, then rename over the target.
// rename(2) is atomic on the same filesystem; on Windows, MoveFileEx with
// MOVEFILE_REPLACE_EXISTING (which Node uses for rename) is also atomic.
// `durable: false` skips the slow fsync, for cache files that can be fetched again.
function atomicWriteFile(filePath: string, content: string, durable = true): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  let fd: number | null = null
  try {
    writeFileSync(tmpPath, content, 'utf-8')
    if (durable) {
      // fsync the file so contents hit disk before the rename
      fd = openSync(tmpPath, 'r+')
      fsyncSync(fd)
      closeSync(fd)
      fd = null
    }
    renameSync(tmpPath, filePath)
  } catch (err) {
    if (fd != null) { try { closeSync(fd) } catch {} }
    try { if (existsSync(tmpPath)) rmSync(tmpPath, { force: true }) } catch {}
    throw err
  }
}

ipcMain.handle('storage:getDataDir', () => getDataDir())

ipcMain.handle('storage:readFile', (_, filename: string) => {
  const filePath = resolveInside(getDataDir(), filename)
  if (!existsSync(filePath)) return null
  return readFileSync(filePath, 'utf-8')
})

ipcMain.handle('storage:writeFile', (_, filename: string, content: string) => {
  const filePath = resolveInside(getDataDir(), filename)
  atomicWriteFile(filePath, content, !filename.startsWith('cache/'))
})

ipcMain.handle('storage:listDir', (_, subdir: string) => {
  const dir = resolveInside(getDataDir(), subdir)
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, isDir: d.isDirectory() }))
  } catch { return [] }
})

ipcMain.handle('storage:deleteFile', (_, filename: string) => {
  const filePath = resolveInside(getDataDir(), filename)
  if (existsSync(filePath)) rmSync(filePath, { force: true })
})

ipcMain.handle('storage:deleteDir', (_, subdir: string) => {
  const dirPath = resolveInside(getDataDir(), subdir)
  // Refuse to wipe the root data dir through this entry point
  if (dirPath === resolve(getDataDir())) throw new Error('Refusing to delete data root')
  if (existsSync(dirPath)) rmSync(dirPath, { recursive: true, force: true })
})

// Delete cached responses past their age. A file's modified time is when it was fetched.
ipcMain.handle('storage:pruneCache', async (_, maxAgeMs: number) => {
  const oldest = Date.now() - maxAgeMs
  const prune = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await prune(path)
      else if ((await stat(path)).mtimeMs < oldest) await unlink(path).catch(() => { /* in use: next time */ })
    }
  }
  for (const kind of ['detail', 'season', 'person']) await prune(join(getDataDir(), 'cache', kind))
})

function copyDirRecursive(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true })
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name)
    const d = join(dest, entry.name)
    if (entry.isDirectory()) copyDirRecursive(s, d)
    else copyFileSync(s, d)
  }
}

ipcMain.handle('storage:migrateDataDir', (_, newDir: string) => {
  if (typeof newDir !== 'string' || !newDir.trim() || newDir.includes('\0')) throw new Error('Invalid directory')
  if (!isAbsolute(newDir)) throw new Error('Path must be absolute')
  const oldDir = resolve(getDataDir())
  const target = resolve(newDir)
  if (oldDir === target) return
  // copyDirRecursive followed by rmSync(oldDir) would either recurse into the
  // newly-created tree (newDir inside oldDir) or wipe the destination after
  // copying (oldDir inside newDir). Refuse either configuration.
  if (target === oldDir + sep || target.startsWith(oldDir + sep)) {
    throw new Error('New data directory cannot be inside the current one')
  }
  if (oldDir.startsWith(target + sep)) {
    throw new Error('New data directory cannot be a parent of the current one')
  }
  // Copying over another library would destroy it.
  if (DATA_ENTRIES.some((name) => existsSync(join(target, name)))) {
    throw new Error('That folder already holds Cinemate data or a "cache" folder. Choose an empty one')
  }
  mkdirSync(target, { recursive: true })
  try {
    for (const name of DATA_FILES) {
      if (existsSync(join(oldDir, name))) copyFileSync(join(oldDir, name), join(target, name))
    }
    for (const name of DATA_FOLDERS) {
      if (existsSync(join(oldDir, name))) copyDirRecursive(join(oldDir, name), join(target, name))
    }
    saveMeta({ dataDir: target })
  } catch (err) {
    removeDataFrom(target)
    throw err
  }
  // The move is done; an old file that can't be deleted is only left behind.
  try { removeDataFrom(oldDir) } catch (err) { console.error('Old data folder not removed:', err) }
})

ipcMain.handle('storage:deleteDataDir', () => removeDataFrom(getDataDir()))

ipcMain.handle('meta:setTheme', (_, theme: Theme) => {
  if (theme === savedTheme() || !isTheme(theme)) return
  saveMeta({ theme })
  followTheme()
})

// ─── Window creation ─────────────────────────────────────────────────────────

// Each theme's --background, --foreground and --muted-foreground (globals.css), for what
// is drawn around the page: the window before the first paint, and the window buttons.
const WINDOW_COLORS: Record<Exclude<Theme, 'system'>, { background: string; glyph: string; dimGlyph: string }> = {
  dark: { background: '#181b25', glyph: '#e4e1ef', dimGlyph: '#9c99ad' },
  ash: { background: '#292929', glyph: '#f2f2f2', dimGlyph: '#b3b3b3' },
  charcoal: { background: '#1a1a1a', glyph: '#ededed', dimGlyph: '#a1a1a1' },
  black: { background: '#000000', glyph: '#ededed', dimGlyph: '#999999' },
  light: { background: '#f6f6f9', glyph: '#1b1929', dimGlyph: '#68647d' }
}

function isTheme(theme: unknown): theme is Theme {
  return theme === 'system' || (typeof theme === 'string' && Object.hasOwn(WINDOW_COLORS, theme))
}

// Dark is the default in the settings.
function savedTheme(): Theme {
  const { theme } = loadMeta()
  return isTheme(theme) ? theme : 'dark'
}

function windowColors(): (typeof WINDOW_COLORS)['dark'] {
  const theme = savedTheme()
  return WINDOW_COLORS[theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : theme]
}

// Also what the page gets for prefers-color-scheme.
function followTheme(): void {
  const theme = savedTheme()
  nativeTheme.themeSource = theme === 'light' || theme === 'system' ? theme : 'dark'
  // Going from one dark theme to another changes nothing for nativeTheme, so it stays silent.
  for (const win of BrowserWindow.getAllWindows()) win.setTitleBarOverlay?.(buttonColors(win.isFocused()))
}

// See-through, so the title bar itself is the background of the buttons. Electron still
// takes the shade for hovering from the colour in front of the "00".
function buttonColors(focused: boolean): { color: string; symbolColor: string } {
  const { background, glyph, dimGlyph } = windowColors()
  return { color: `${background}00`, symbolColor: focused ? glyph : dimGlyph }
}

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 680,
    minHeight: 520,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...buttonColors(true), height: 32 },
    backgroundColor: windowColors().background,
    autoHideMenuBar: true,
    icon: join(__dirname, '../../resources/icon.ico'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: [`--country=${app.getLocaleCountryCode()}`, `--theme=${savedTheme()}`],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const u = new URL(details.url)
      if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') {
        shell.openExternal(details.url)
      }
    } catch {
      // Invalid URL - silently drop
    }
    return { action: 'deny' }
  })

  // Block navigation away from the app. We allow only navigation to the same
  // page the renderer was originally loaded from (router reloads, hash changes)
  // and route http(s) externally via the shell. File:// navigation to any other
  // path is rejected - a compromised renderer could otherwise navigate to
  // arbitrary local files and exfiltrate their contents.
  const isDev = is.dev && !!process.env['ELECTRON_RENDERER_URL']
  const initialUrl = isDev
    ? new URL(process.env['ELECTRON_RENDERER_URL']!)
    : new URL('file://' + join(__dirname, '../renderer/index.html').replace(/\\/g, '/'))

  mainWindow.webContents.on('will-navigate', (event, url) => {
    let u: URL
    try { u = new URL(url) } catch { event.preventDefault(); return }
    const samePage =
      u.protocol === initialUrl.protocol &&
      u.host === initialUrl.host &&
      u.pathname === initialUrl.pathname
    if (samePage) return
    event.preventDefault()
    if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(url)
  })

  if (isDev) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']!)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // macOS has its own buttons and no setTitleBarOverlay.
  const paintButtons = (focused: boolean): void => mainWindow.setTitleBarOverlay?.(buttonColors(focused))
  const onThemeChange = (): void => paintButtons(mainWindow.isFocused())
  mainWindow.on('focus', () => paintButtons(true))
  mainWindow.on('blur', () => paintButtons(false))
  nativeTheme.on('updated', onThemeChange)
  mainWindow.on('closed', () => nativeTheme.off('updated', onThemeChange))
}

app.whenReady().then(() => {
  if (!isOnlyCopy) return
  electronApp.setAppUserModelId('com.cinemate.app')

  ipcMain.handle('shell:openDataFolder', async () => {
    const dataPath = getDataDir()
    try { mkdirSync(dataPath, { recursive: true }) } catch {}
    const err = await shell.openPath(dataPath)
    if (err) console.error('shell.openPath failed:', err)
  })

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window, { escToCloseWindow: false, zoom: true })   // leaves Ctrl and plus or minus working
  })

  followTheme()

  initUpdater()
  createWindow()
  checkForUpdatesOnStartup()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Pause `app.quit()` until the renderer flushes pending debounced writes.
// Without this, `window-all-closed` -> `app.quit()` tears down the main process
// before the renderer's beforeunload IPC round-trip can complete and the last
// mutations are lost.
let isFlushing = false
let isQuitting = false
app.on('before-quit', (e) => {
  if (isQuitting) return
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (!win) return
  if (isFlushing) return
  e.preventDefault()
  isFlushing = true
  const wc = win.webContents
  const done = (): void => {
    isQuitting = true
    isFlushing = false
    app.quit()
  }
  const timer = setTimeout(done, 3000)
  ipcMain.once('app:flush-complete', () => {
    clearTimeout(timer)
    done()
  })
  try { wc.send('app:flush-pending') } catch { clearTimeout(timer); done() }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
