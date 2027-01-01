import { beforeEach, expect, it, vi } from 'vitest'
import type { LibraryEntry } from '../types'
import { backUpDaily, setLibraryEntries } from './db'
import { parseBackup } from './importHelpers'
import { dayKey } from './utils'

vi.mock('sonner', () => ({ toast: {} }))

const files = new Map<string, string>()
const backups = (): string[] => [...files.keys()].filter((f) => f.startsWith('cinemate-backups/')).sort()

beforeEach(() => {
  files.clear()
  vi.stubGlobal('window', { electron: { storage: {
    listDir: async (dir: string) => [...files.keys()].filter((f) => f.startsWith(`${dir}/`)).map((f) => ({ name: f.slice(dir.length + 1), isDir: false })),
    writeFile: async (file: string, text: string) => { files.set(file, text) },
    deleteFile: async (file: string) => { files.delete(file) },
  } } })
})

it('backs up once a day, keeps the last 7 and leaves other files alone', async () => {
  await backUpDaily()
  expect(backups()).toEqual([])   // nothing in the library yet

  for (let day = 1; day <= 9; day++) files.set(`cinemate-backups/cinemate-backup-2020-01-0${day}.json`, '')
  files.set('cinemate-backups/mine.json', '')
  setLibraryEntries([{ id: 'movie:1', title: 'Film' } as LibraryEntry])
  await backUpDaily()

  const today = `cinemate-backups/cinemate-backup-${dayKey()}.json`
  expect(backups()).toEqual([
    ...[4, 5, 6, 7, 8, 9].map((day) => `cinemate-backups/cinemate-backup-2020-01-0${day}.json`), today, 'cinemate-backups/mine.json',
  ])
  expect(parseBackup(files.get(today)!).library).toHaveLength(1)

  files.set(today, 'morning')
  await backUpDaily()
  expect(files.get(today)).toBe('morning')
})
