import type { AccentColor, Theme } from '../types'

type Triple = [number, number, number]

export const ACCENTS: Record<AccentColor, string> = {
  purple: '#a18cc5',
  indigo: '#7b83eb',
  blue: '#589ee4',
  teal: '#4fc9c1',
  green: '#3ecc89',
  yellow: '#eebf3f',
  orange: '#f0964c',
  red: '#d86464',
  pink: '#dd6ea6',
  gray: '#a3a3a3',
}

/** The hex of an accent. Settings can come from a backup, so anything unknown is purple. */
export function accentHex(accent: AccentColor): string {
  return Object.hasOwn(ACCENTS, accent) ? ACCENTS[accent] : ACCENTS.purple
}

/** The classes of <html> for a theme. Every dark shade also has `dark`, for Tailwind's dark: variants. */
export function themeClass(theme: Theme): string {
  if (theme === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  return theme === 'light' || theme === 'dark' ? theme : `dark ${theme}`
}

/** "228 22% 12%", as in globals.css, to red, green and blue from 0 to 1. */
export function hslToRgb(hsl: string): Triple {
  const [h, s, l] = hsl.split(' ').map(parseFloat)
  const channel = (n: number): number => {
    const k = (n + h / 30) % 12
    return l / 100 - (s / 100) * Math.min(l / 100, 1 - l / 100) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [channel(0), channel(8), channel(4)]
}

function hexToHsl(hex: string): Triple {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  const l = max - d / 2
  if (d === 0) return [0, 0, l * 100]
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, (d / (1 - Math.abs(2 * l - 1))) * 100, l * 100]
}

/** WCAG 2 contrast ratio, from 1 to 21. */
export function contrast(a: Triple, b: Triple): number {
  const luminance = (c: Triple): number => {
    const [r, g, bl] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export interface Surfaces { background: string; card: string; muted: string }

/** The lowest contrast of a text colour: on a plain surface, and on one tinted with the colour itself (badges, tabs). */
export function textContrast(color: string, { background, card, muted }: Surfaces): number {
  const text = hslToRgb(color)
  const onTint = (surface: string): number =>
    contrast(text, hslToRgb(surface).map((v, i) => v * 0.85 + text[i] * 0.15) as Triple)
  return Math.min(contrast(text, hslToRgb(muted)), onTint(background), onTint(card))
}

/** The accent as an HSL triple, made lighter or darker only as far as text in it needs (WCAG AA, 4.5). */
export function readableAccent(accent: AccentColor, surfaces: Surfaces, dark: boolean): string {
  const [h, s, l] = hexToHsl(accentHex(accent))
  const at = (lightness: number): string => `${h.toFixed(1)} ${s.toFixed(1)}% ${lightness.toFixed(1)}%`
  let lightness = l
  while (textContrast(at(lightness), surfaces) < 4.5 && (dark ? lightness < 100 : lightness > 0)) {
    lightness = Math.min(100, Math.max(0, lightness + (dark ? 1 : -1)))
  }
  return at(lightness)
}

/** Show a theme and accent, and let the main process know the theme so the next start opens in it (no flash). */
export function applyTheme(theme: Theme, accent: AccentColor): void {
  const root = document.documentElement
  root.className = themeClass(theme)
  const styles = getComputedStyle(root)
  const token = (name: string): string => styles.getPropertyValue(name).trim()
  const surfaces = { background: token('--background'), card: token('--card'), muted: token('--muted') }
  const color = readableAccent(accent, surfaces, root.classList.contains('dark'))
  for (const name of ['--primary', '--accent', '--ring']) root.style.setProperty(name, color)
  const black = '0 0% 0%'
  root.style.setProperty('--primary-on-poster', readableAccent(accent, { background: black, card: black, muted: black }, true))
  window.electron.meta.setTheme(theme).catch(() => { /* only costs a flash */ })
}
