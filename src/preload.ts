/**
 * All Busy Bee pages see of the desktop app: `window.busyBeeDesktop`. The web
 * app feature-detects it, so keep it small and only ever add to it.
 */
import { contextBridge, ipcRenderer } from 'electron'

const version = process.argv.find((arg) => arg.startsWith('--busy-bee-desktop='))?.split('=')[1] ?? 'unknown'

contextBridge.exposeInMainWorld('busyBeeDesktop', {
  version,
  platform: process.platform,
  /** A native notification. Clicking it brings the app forward and opens `path`, an in-app path like /tasks/123. */
  notify: (notification: { title: string; body?: string; path?: string }) => ipcRenderer.invoke('busy-bee:notify', notification),
  /** The count on the Mac dock icon (0 clears it). Windows has no count badge, so this returns false there. */
  setBadgeCount: (count: number) => ipcRenderer.invoke('busy-bee:badge', count),
})

// Mac: the back and forward buttons on a mouse. (Windows sends them as app commands; main.ts.)
if (process.platform === 'darwin') {
  window.addEventListener('mouseup', (event) => {
    if (event.button === 3) history.back()
    if (event.button === 4) history.forward()
  })
}

/**
 * The title bar (title-bar.ts) takes the colour of the top of the page, whatever
 * theme it's in: the first opaque background up from the element there. A dimmed
 * backdrop under a dialog isn't opaque, so it never counts. A canvas turns any
 * CSS colour (rgb, oklch…) into #rrggbb.
 */
function topColor(): string | null {
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!canvas) return null
  for (let element = document.elementFromPoint(innerWidth / 2, 0); element; element = element.parentElement) {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = 'transparent'
    canvas.fillStyle = getComputedStyle(element).backgroundColor
    canvas.fillRect(0, 0, 1, 1)
    const [r, g, b, alpha] = canvas.getImageData(0, 0, 1, 1).data
    if (alpha === 255) return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`
  }
  return null
}

let reportedColor: string | null = null
function reportTopColor() {
  const color = topColor()
  if (!color || color === reportedColor) return
  reportedColor = color
  ipcRenderer.send('busy-bee:top-color', color)
}

let measuring: ReturnType<typeof setTimeout> | undefined
/** Theme changes can animate, so measure once they've settled. */
function measureSoon() {
  clearTimeout(measuring)
  measuring = setTimeout(reportTopColor, 300)
}

window.addEventListener('DOMContentLoaded', () => {
  reportTopColor()
  const themeChanges = new MutationObserver(measureSoon)
  for (const element of [document.documentElement, document.body]) {
    if (element) themeChanges.observe(element, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', measureSoon)
})
window.addEventListener('load', measureSoon)
// After a navigation inside the page (main.ts asks): a new route can bring a different header.
ipcRenderer.on('busy-bee:measure-top-color', measureSoon)
