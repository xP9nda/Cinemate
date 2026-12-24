import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { MarkdownContent } from './MarkdownContent'

it('gets past a heading mark with no heading, which used to freeze the app', () => {
  expect(renderToStaticMarkup(createElement(MarkdownContent, { children: '# \nLoved it' }))).toContain('Loved it')
})
