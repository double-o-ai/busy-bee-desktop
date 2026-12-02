/**
 * The title bar Busy Bee draws across the top of its window: Back and Forward
 * beside the window buttons, in the colour of the page under it. Pure, so it's
 * tested without Electron (title-bar.test.ts); main.ts puts it in the window
 * and title-bar-preload.ts connects its buttons.
 */
export const TITLE_BAR_HEIGHT = 40

/** Where the Mac's red, yellow and green buttons sit: centred in the bar. */
export const TRAFFIC_LIGHTS = { x: 14, y: 13 }

export type Rgb = { r: number; g: number; b: number }
type Rect = { x: number; y: number; width: number; height: number }

/** What the bar shows; main.ts sends it whenever any of it changes. */
export type TitleBarState = {
  canGoBack: boolean
  canGoForward: boolean
  /** A page is loading: the bar shows a moving line along its bottom edge, as a browser tab shows a spinner. */
  loading: boolean
  /** The page's colour where the bar meets it, #rrggbb. */
  background: string
  /** Light icons on a dark background. */
  dark: boolean
  /** Room on the left for the Mac's window buttons. */
  inset: number
  /** Room on the right for Windows' minimise, maximise and close. */
  insetRight: number
}

/** A find-in-page result for the bar's Find box (Electron's found-in-page). */
export type FindResult = { active: number; matches: number }

/** The bar across the top of the window's content, the page under it. */
export function splitWindow({ width, height }: { width: number; height: number }): { bar: Rect; page: Rect } {
  const bar = Math.min(TITLE_BAR_HEIGHT, height)
  return { bar: { x: 0, y: 0, width, height: bar }, page: { x: 0, y: bar, width, height: height - bar } }
}

/** The Mac's window buttons take the bar's left end, except in full screen, where they're hidden. */
export function barInset(platform: string, fullScreen: boolean): number {
  return platform === 'darwin' && !fullScreen ? 84 : 8
}

/** Windows draws its three window buttons (46 px each) over the bar's right end. */
export function barInsetRight(platform: string): number {
  return platform === 'darwin' ? 8 : 146
}

/** "3 of 12", "No results", or nothing before a search. */
export function findLabel(query: string, result: FindResult | null): string {
  if (!query || !result) return ''
  return result.matches ? `${result.active} of ${result.matches}` : 'No results'
}

/** "#rrggbb", the only colour form the page reports (preload.ts). */
export function parseHexColor(value: unknown): Rgb | null {
  const match = typeof value === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value) : null
  if (!match) return null
  const [r, g, b] = match.slice(1).map((pair) => parseInt(pair, 16))
  return { r, g, b }
}

export const toHex = ({ r, g, b }: Rgb) => `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`

/** Whether light icons read better than dark ones: relative luminance (WCAG) under the point where both contrast equally. */
export function isDark({ r, g, b }: Rgb): boolean {
  const linear = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) < 0.179
}

// Lucide's arrow-left, arrow-right, menu, chevron-up, chevron-down and x (ISC licence: LICENSE).
const ICONS = {
  back: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  forward: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
}

const button = (id: string, label: string, icon: string, disabled: boolean) =>
  `<button id="${id}" title="${label}" aria-label="${label}" tabindex="-1"${disabled ? ' disabled' : ''}>` +
  `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></button>`

/**
 * The bar's own page. Windows gets a menu button too: without a system title
 * bar it has no menu bar, so this is how File, Edit, View and Help stay
 * reachable. The Find box (⌘F / Ctrl+F) opens at the right end; the keyboard
 * comes here only while it's open.
 */
export function titleBarHtml(platform: string): string {
  const mac = platform === 'darwin'
  const shortcut = (macKeys: string, windowsKeys: string) => (mac ? macKeys : windowsKeys)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Busy Bee</title>
<style>
  :root {
    --bg: #ffffff; --ink: rgba(0, 0, 0, 0.6); --hover: rgba(0, 0, 0, 0.06); --press: rgba(0, 0, 0, 0.11); --field: rgba(0, 0, 0, 0.05);
    --line: rgba(0, 0, 0, 0.14); --accent: #f59e0b; --inset: ${barInset(platform, false)}px; --inset-right: ${barInsetRight(platform)}px;
  }
  :root.dark {
    --ink: rgba(255, 255, 255, 0.72); --hover: rgba(255, 255, 255, 0.09); --press: rgba(255, 255, 255, 0.15); --field: rgba(255, 255, 255, 0.08);
    --line: rgba(255, 255, 255, 0.18);
  }
  html, body { margin: 0; height: 100%; overflow: hidden }
  body {
    position: relative; display: flex; align-items: center; gap: 2px; box-sizing: border-box;
    padding-left: var(--inset); padding-right: var(--inset-right);
    background: var(--bg); color: var(--ink); cursor: default; user-select: none;
    font: 12px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    -webkit-app-region: drag;
  }
  button {
    -webkit-app-region: no-drag;
    display: grid; place-items: center; flex: none; width: 28px; height: 28px; padding: 0;
    border: 0; border-radius: 6px; background: transparent; color: inherit;
  }
  button:hover:not(:disabled) { background: var(--hover) }
  button:active:not(:disabled) { background: var(--press) }
  button:disabled { opacity: 0.35 }
  svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round }
  .grow { flex: 1 }
  #notice {
    position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); padding: 3px 10px; border-radius: 999px;
    background: var(--field); white-space: nowrap; opacity: 0; transition: opacity 0.2s; pointer-events: none;
  }
  #notice.shown { opacity: 1 }
  #find {
    -webkit-app-region: no-drag; display: flex; align-items: center; gap: 2px; margin: 0;
    padding: 0 2px 0 8px; height: 28px; border-radius: 7px; background: var(--field);
  }
  #find[hidden] { display: none }
  #find input {
    width: 180px; padding: 0; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; user-select: text;
  }
  #find input::placeholder { color: inherit; opacity: 0.6 }
  #find input::-webkit-search-cancel-button { display: none }
  #find output { min-width: 56px; padding: 0 4px; text-align: right; white-space: nowrap; opacity: 0.75; font-variant-numeric: tabular-nums }
  #find button { width: 24px; height: 24px }
  #find svg { width: 14px; height: 14px }
  #progress { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; overflow: hidden; opacity: 0; transition: opacity 0.2s }
  :root.loading #progress { opacity: 1; transition-delay: 0.15s }
  #progress::before {
    content: ""; position: absolute; top: 0; bottom: 0; left: -30%; width: 30%; border-radius: 2px; background: var(--accent);
    animation: travel 1.1s ease-in-out infinite; animation-play-state: paused;
  }
  :root.loading #progress::before { animation-play-state: running }
  @keyframes travel { to { left: 100% } }
  @media (prefers-reduced-motion: reduce) {
    #progress::before { animation: none; left: 0; width: 100%; opacity: 0.6 }
  }
</style>
</head>
<body>
${mac ? '' : button('menu', 'Menu', ICONS.menu, false)}
${button('back', `Back (${shortcut('⌘[', 'Alt+Left')})`, ICONS.back, true)}
${button('forward', `Forward (${shortcut('⌘]', 'Alt+Right')})`, ICONS.forward, true)}
<div class="grow"></div>
<div id="notice" role="status" aria-live="polite"></div>
<form id="find" role="search" hidden>
<input id="find-text" type="search" placeholder="Find in page" aria-label="Find in page" spellcheck="false" autocomplete="off">
<output id="find-count" for="find-text"></output>
${button('find-previous', `Previous (${shortcut('⇧⌘G', 'Shift+Enter')})`, ICONS.up, false)}
${button('find-next', `Next (${shortcut('⌘G', 'Enter')})`, ICONS.down, false)}
${button('find-close', 'Close (Esc)', ICONS.close, false)}
</form>
<div id="progress" aria-hidden="true"></div>
<script>
  const bar = window.titleBar
  const root = document.documentElement
  const back = document.getElementById('back')
  const forward = document.getElementById('forward')
  const menu = document.getElementById('menu')
  const notice = document.getElementById('notice')
  const find = document.getElementById('find')
  const findText = document.getElementById('find-text')
  const findCount = document.getElementById('find-count')
  // A click never moves the keyboard here: it belongs to the page under the bar. Only the Find box takes it.
  document.addEventListener('mousedown', (event) => {
    if (event.target !== findText) event.preventDefault()
  })
  back.addEventListener('click', () => bar.back())
  forward.addEventListener('click', () => bar.forward())
  menu?.addEventListener('click', () => {
    const box = menu.getBoundingClientRect()
    bar.menu(box.left, box.bottom)
  })
  bar.onState((state) => {
    back.disabled = !state.canGoBack
    forward.disabled = !state.canGoForward
    root.style.setProperty('--bg', state.background)
    root.style.setProperty('--inset', state.inset + 'px')
    root.style.setProperty('--inset-right', state.insetRight + 'px')
    root.classList.toggle('dark', state.dark)
    root.classList.toggle('loading', state.loading)
  })

  let noticeTimer
  bar.onNotice((text) => {
    notice.textContent = text
    notice.classList.add('shown')
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => notice.classList.remove('shown'), 1600)
  })

  // Typing starts a new search; Enter, the arrows and ⌘G step through it.
  const search = () => {
    findCount.value = ''
    bar.find(findText.value, { findNext: true, forward: true })
  }
  const step = (forwards) => {
    if (findText.value) bar.find(findText.value, { findNext: false, forward: forwards })
  }
  const closeFind = () => {
    find.hidden = true
    findCount.value = ''
    bar.closeFind()
  }
  bar.onFindOpen(() => {
    find.hidden = false
    findText.focus()
    findText.select()
    if (findText.value) search()
  })
  bar.onFindResult((label) => {
    findCount.value = label
  })
  findText.addEventListener('input', search)
  findText.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      step(!event.shiftKey)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeFind()
    }
  })
  find.addEventListener('submit', (event) => event.preventDefault())
  document.getElementById('find-previous').addEventListener('click', () => step(false))
  document.getElementById('find-next').addEventListener('click', () => step(true))
  document.getElementById('find-close').addEventListener('click', closeFind)
</script>
</body>
</html>`
}
