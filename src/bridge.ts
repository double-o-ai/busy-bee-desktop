/**
 * Checks on what Busy Bee pages send through window.busyBeeDesktop
 * (preload.ts). Pure, so they're tested without Electron (bridge.test.ts).
 */
export type DesktopNotification = { title: string; body: string; path?: string }

const MAX_TITLE = 120
const MAX_BODY = 400
const MAX_BADGE = 9999

/** An in-app path like "/tasks/123". Never "//host", "/\host" or a full URL, which would leave Busy Bee. */
export function isAppPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
}

export function parseNotification(input: unknown): DesktopNotification | null {
  if (!input || typeof input !== 'object') return null
  const { title, body, path } = input as Record<string, unknown>
  if (typeof title !== 'string' || !title.trim()) return null
  if (body !== undefined && typeof body !== 'string') return null
  if (path !== undefined && !isAppPath(path)) return null
  return { title: title.slice(0, MAX_TITLE), body: (body ?? '').slice(0, MAX_BODY), ...(path ? { path } : {}) }
}

export function parseBadgeCount(input: unknown): number | null {
  if (typeof input !== 'number' || !Number.isInteger(input) || input < 0) return null
  return Math.min(input, MAX_BADGE)
}
