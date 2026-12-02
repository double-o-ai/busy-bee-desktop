import { app, BaseWindow, Rectangle, screen } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

type WindowState = { bounds: Partial<Rectangle> & { width: number; height: number }; maximized: boolean }

const DEFAULT_STATE: WindowState = { bounds: { width: 1360, height: 900 }, maximized: false }

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json')

/** Last session's size and position, unless that spot is no longer on any screen. */
export function restoreWindowState(): WindowState {
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as WindowState
    const { x, y, width, height } = saved.bounds
    const onScreen =
      typeof x === 'number' &&
      typeof y === 'number' &&
      screen.getAllDisplays().some(({ workArea: area }) =>
        x < area.x + area.width && x + width > area.x && y < area.y + area.height && y + height > area.y)
    return onScreen ? saved : { ...DEFAULT_STATE, maximized: saved.maximized === true }
  } catch {
    return DEFAULT_STATE
  }
}

export function saveWindowState(win: BaseWindow) {
  try {
    const state: WindowState = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
    fs.writeFileSync(stateFile(), JSON.stringify(state))
  } catch {
    // Forgetting the window position is harmless; never block closing over it.
  }
}
