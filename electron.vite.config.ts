import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { readFileSync } from 'fs'
import type { Plugin } from 'vite'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string }

// Locks the page down to its own scripts and the services it uses. It lives in the
// page because Electron never applies response headers to one opened from disk.
// Build only: the dev server depends on inline scripts and a websocket. Inline
// styles are required by React/Radix at runtime.
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: blob: https://image.tmdb.org",
        "font-src 'self' data: https://fonts.gstatic.com",
        "connect-src 'self' https://api.themoviedb.org https://www.omdbapi.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'"
      ].join('; ')
    },
    injectTo: 'head-prepend'
  }]
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@main': resolve('src/main')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@preload': resolve('src/preload')
      }
    }
  },
  renderer: {
    define: {
      __APP_VERSION__: JSON.stringify(version)
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@': resolve('src/renderer/src')
      }
    },
    plugins: [react(), contentSecurityPolicy]
  }
})
