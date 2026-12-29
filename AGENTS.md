# Cinemate - Electron App

Personal movie & TV tracking app built with Electron + React + Tailwind CSS.

## Tech Stack
- **Electron** via `electron-vite` (main process + preload + renderer)
- **React 18** + TypeScript
- **Tailwind CSS** + **Radix UI** primitives (shadcn/ui pattern)
- **Zustand** for global state
- **JSON files** in the user data dir for persistence (read/written by the Electron main process via IPC; atomic writes, debounced flush)
- **React Router v6** (hash mode) for routing
- **Recharts** for statistics charts
- **Sonner** for toast notifications
- **TMDb API** (v3) for movie/TV data

## Commands
```bash
npm run dev      # Start dev server + Electron
npm run build    # Type-check and build for production
npm test         # Unit tests (vitest, next to the code as *.test.ts)
npm run dist     # Package as installer
```

## Project Structure
```
src/
  main/           Electron main process (BrowserWindow, IPC)
  preload/        Context bridge (storage + updater IPC)
  renderer/src/
    App.tsx         Router + init
    globals.css     Tailwind + CSS custom properties (theme tokens)
    lib/
      db.ts         JSON-file storage via IPC (settings, library, watchHistory, lists, cache)
      tmdb.ts       TMDb API client (rate-limited, cached)
      store.ts      Zustand store (all app state + actions)
      utils.ts      cn(), date/image helpers
    types/index.ts  All TypeScript interfaces
    components/
      ui/           Radix UI + Tailwind primitives (Button, Dialog, etc.)
      layout/       TitleBar, Sidebar, Layout
      shared/       MediaCard, PosterGrid, RatingInput, LogEntryModal, MediaEditSheet, ConfirmDialog
    views/          One file per route (Home, Search, Detail, Library, ...)
```

## Character Rules
Typographic characters that read as AI-generated are **not permitted** anywhere in
this repo: not in UI copy, code, comments, commit messages or docs.

| Banned | Use instead |
| --- | --- |
| `—` em dash | ` - ` (spaced hyphen), or split the sentence |
| `–` en dash | `-` for ranges (`2019-2024`), ` - ` as punctuation |
| `·` middle dot | `,` in prose, `/` in compact labels, or a rendered separator element |
| `…` ellipsis | `...` (three periods) |
| `“ ” ‘ ’` curly quotes | `"` and `'` |
| `•` bullet, `→` arrow, `✓` check, etc. | in UI: a lucide icon. In comments: `-` and `->` |

Where a separator is decorative rather than textual, prefer iconography or layout
(flex `gap`, a bordered element) over a punctuation character. The box-drawing
`─` in `// ─── Section ───` comment banners is an established convention in this
codebase and is fine - it is a divider, not punctuation.

To check the tree:
```bash
grep -rn -e '—' -e '–' -e '·' -e '…' -e '“' -e '”' -e '’' -e '•' -e '→' -e '✓' src/
```

## Key Notes
- TMDb API key is required - enter it in Settings on first launch
- All data is local (JSON files in the user data dir; no backend)
- Theme tokens live in `globals.css` as CSS custom properties
- Window frame is hidden; Electron draws the minimize/maximize/close buttons over TitleBar.tsx (titleBarOverlay in main/index.ts)
- The `cn()` utility merges Tailwind classes (clsx + tailwind-merge)
- Packages for the renderer go in `devDependencies`: they are bundled. All of `dependencies` ships with the app, so it only holds what the main process loads
