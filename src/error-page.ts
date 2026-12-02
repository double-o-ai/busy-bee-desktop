/**
 * What the window shows when a page doesn't load. A browser shows its own
 * error page; Electron shows a blank window with no way to try again. Pure, so
 * it's tested without Electron (error-page.test.ts); main.ts lays it over the
 * page and error-page-preload.ts connects its button.
 */
import { destinationOf } from './navigation'

export type LoadFailure = {
  title: string
  detail: string
  /** Chromium's name for it, e.g. ERR_INTERNET_DISCONNECTED, shown small for support. */
  code: string
  /** Worth retrying on its own (the network, or the server, may come back); a bad certificate isn't. */
  autoRetry: boolean
}

/** What the error page shows, sent whenever it changes; null hides it. */
export type ErrorPageState = LoadFailure & {
  /** A retry is loading behind it. */
  loading: boolean
  /** The title bar's colour, so the two read as one surface. */
  background: string
  dark: boolean
}

/** Chromium's net error codes (net/base/net_error_list.h) this names. */
const OFFLINE = new Set([-106])
const NOT_FOUND = new Set([-105, -137])
const NOT_ANSWERING = new Set([-7, -15, -21, -100, -101, -102, -104, -109, -118, -130, -324])
const NOT_SECURE = new Set([-107, -113])

/** How long auto-retry waits between tries. */
export const RETRY_EVERY_MS = 15_000

function siteName(url: string, origins: Set<string>): string {
  if (destinationOf(url, origins) === 'app') return 'Busy Bee'
  try {
    return new URL(url).hostname || 'This site'
  } catch {
    return 'This site'
  }
}

export function describeLoadFailure(code: number, description: string, url: string, origins: Set<string>): LoadFailure {
  const site = siteName(url, origins)
  const name = description || `Error ${code}`
  if (OFFLINE.has(code)) {
    return { title: "You're offline", detail: 'This page will load again when your connection is back.', code: name, autoRetry: true }
  }
  if (NOT_FOUND.has(code)) {
    return { title: `Can't find ${site}`, detail: 'Check your internet connection. Busy Bee keeps trying.', code: name, autoRetry: true }
  }
  if (NOT_ANSWERING.has(code)) {
    return { title: `Can't reach ${site}`, detail: `${site} isn't answering right now. Busy Bee keeps trying.`, code: name, autoRetry: true }
  }
  if (NOT_SECURE.has(code) || (code <= -200 && code > -300)) {
    return {
      title: "This connection isn't private",
      detail: `${site}'s security certificate couldn't be verified, so the page wasn't loaded.`,
      code: name,
      autoRetry: false,
    }
  }
  if (code === -310) {
    return { title: 'This page keeps redirecting', detail: 'Try again, or sign out and back in.', code: name, autoRetry: false }
  }
  return { title: "This page didn't load", detail: `Something went wrong loading it (${name}).`, code: name, autoRetry: false }
}

// Lucide's cloud-off (ISC licence: LICENSE).
const ICON =
  '<path d="m2 2 20 20"/><path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193"/><path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07"/>'

/** The error page's own page: it loads nothing, and only main.ts fills it in. */
export function errorPageHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Busy Bee</title>
<style>
  :root { --bg: #ffffff; --ink: #1c1917; --muted: rgba(0, 0, 0, 0.55); --button: #1c1917; --button-ink: #ffffff; color-scheme: light }
  :root.dark { --ink: #f5f5f4; --muted: rgba(255, 255, 255, 0.6); --button: #f5f5f4; --button-ink: #111111; color-scheme: dark }
  html, body { margin: 0; height: 100% }
  body {
    display: grid; place-items: center; background: var(--bg); color: var(--ink);
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; cursor: default; user-select: none;
  }
  main { max-width: 420px; padding: 24px; text-align: center }
  svg { width: 40px; height: 40px; fill: none; stroke: var(--muted); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round }
  h1 { margin: 12px 0 6px; font-size: 20px; font-weight: 600; letter-spacing: -0.01em }
  p { margin: 0; color: var(--muted) }
  button {
    margin-top: 20px; min-width: 128px; padding: 8px 16px; border: 0; border-radius: 8px;
    background: var(--button); color: var(--button-ink); font: inherit; font-weight: 500;
  }
  button:disabled { opacity: 0.55 }
  button:focus-visible { outline: 2px solid #f59e0b; outline-offset: 2px }
  code { display: block; margin-top: 16px; font: 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted) }
</style>
</head>
<body>
<main>
<svg viewBox="0 0 24 24" aria-hidden="true">${ICON}</svg>
<h1 id="title"></h1>
<p id="detail"></p>
<button id="retry" type="button">Try Again</button>
<code id="code"></code>
</main>
<script>
  // Named api: redeclaring the preload's window.errorPage is a SyntaxError that stops this whole script.
  const api = window.errorPage
  const root = document.documentElement
  const retry = document.getElementById('retry')
  let timer
  retry.addEventListener('click', () => api.retry())
  // Back online: try straight away rather than at the next tick.
  addEventListener('online', () => api.retry())
  api.onState((state) => {
    clearInterval(timer)
    if (!state) return
    document.getElementById('title').textContent = state.title
    document.getElementById('detail').textContent = state.detail
    document.getElementById('code').textContent = state.code
    root.style.setProperty('--bg', state.background)
    root.classList.toggle('dark', state.dark)
    retry.disabled = state.loading
    retry.textContent = state.loading ? 'Trying again…' : 'Try Again'
    if (!state.loading) retry.focus()
    if (state.autoRetry) timer = setInterval(() => api.retry(), ${RETRY_EVERY_MS})
  })
</script>
</body>
</html>`
}
