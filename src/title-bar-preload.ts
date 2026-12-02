/**
 * All the title bar's page (title-bar.ts) can do: go back and forward in the
 * Busy Bee page under it, open the app menu, and find text in that page.
 * main.ts acts only on messages from the bar itself.
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('titleBar', {
  back: () => ipcRenderer.send('title-bar:back'),
  forward: () => ipcRenderer.send('title-bar:forward'),
  /** The app menu, under the menu button (Windows). */
  menu: (x: number, y: number) => ipcRenderer.send('title-bar:menu', x, y),
  /** Find `text` in the page: `findNext` starts a new search, `forward: false` steps backwards. An empty `text` clears it. */
  find: (text: string, options: { findNext?: boolean; forward?: boolean }) => ipcRenderer.send('title-bar:find', text, options),
  closeFind: () => ipcRenderer.send('title-bar:find-close'),
  onState: (listener: (state: unknown) => void) => {
    ipcRenderer.on('title-bar:state', (_event, state: unknown) => listener(state))
  },
  /** ⌘F / Ctrl+F from the menu: show the Find box and put the keyboard in it. */
  onFindOpen: (listener: () => void) => {
    ipcRenderer.on('title-bar:find-open', () => listener())
  },
  /** "3 of 12" or "No results" (title-bar.ts findLabel). */
  onFindResult: (listener: (label: string) => void) => {
    ipcRenderer.on('title-bar:find-result', (_event, label: unknown) => listener(typeof label === 'string' ? label : ''))
  },
  /** A short notice in the middle of the bar, e.g. "Link copied". */
  onNotice: (listener: (text: string) => void) => {
    ipcRenderer.on('title-bar:notice', (_event, text: unknown) => listener(typeof text === 'string' ? text : ''))
  },
})
