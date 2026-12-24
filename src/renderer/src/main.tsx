import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import './globals.css'

// Added here, not in index.html: a stylesheet link in the page holds back the
// first paint until Google answers, which offline it never does.
const fonts = document.createElement('link')
fonts.rel = 'stylesheet'
fonts.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,300;0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=DM+Serif+Display:ital@0;1&display=swap'
document.head.append(fonts)

// The main process makes this query answer with the saved theme, so the first frame has it too.
document.documentElement.className = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
