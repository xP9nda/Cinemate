import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AccentColor } from '../types'
import { ACCENTS, accentHex, contrast, hslToRgb, readableAccent, textContrast, type Surfaces } from './theme'

const css = readFileSync(new URL('../globals.css', import.meta.url), 'utf-8')

function tokens(selector: string): Surfaces & Record<string, string> {
  const block = css.split(`  ${selector} {`)[1].split('}')[0]
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]])) as Surfaces & Record<string, string>
}

describe.each([':root', '.ash', '.charcoal', '.black', '.light'])('contrast in %s', (selector) => {
  const t = { ...tokens(':root'), ...tokens(selector) }
  const resolve = (value: string): string => value.startsWith('var(--') ? t[value.slice(6, -1)] : value

  it.each(['background', 'card', 'popover', 'secondary', 'muted', 'input'])('text on %s', (surface) => {
    expect(contrast(hslToRgb(t.foreground), hslToRgb(t[surface]))).toBeGreaterThanOrEqual(7)
    expect(contrast(hslToRgb(t['muted-foreground']), hslToRgb(t[surface]))).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['destructive', 'teal', 'success', 'warning', 'info'])('%s as text', (name) => {
    expect(textContrast(t[name], t)).toBeGreaterThanOrEqual(4.5)
  })

  it('text on teal', () => {
    expect(contrast(hslToRgb(resolve(t['teal-foreground'])), hslToRgb(t.teal))).toBeGreaterThanOrEqual(4.5)
  })

  it.each(Object.keys(ACCENTS) as AccentColor[])('accent %s', (accent) => {
    const color = readableAccent(accent, t, selector !== '.light')
    expect(textContrast(color, t)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(hslToRgb(resolve(t['primary-foreground'])), hslToRgb(color))).toBeGreaterThanOrEqual(4.5)
  })
})

it('falls back to purple for an accent it does not know', () => {
  expect(accentHex('url(x)' as AccentColor)).toBe(ACCENTS.purple)
  expect(accentHex('constructor' as AccentColor)).toBe(ACCENTS.purple)
})
