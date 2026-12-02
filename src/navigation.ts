/**
 * Where a link or redirect may go. Pure, so the policy is tested without
 * Electron (navigation.test.ts); main.ts applies it to every window.
 */
export type Destination =
  /** Busy Bee itself: stays in the window. */
  | 'app'
  /** Another site that will send you back: an OAuth request whose redirect_uri is Busy Bee. Stays in the window until it does. */
  | 'sign-in'
  /** Google refuses sign-in inside desktop apps, so its pages never load in the window. */
  | 'google'
  /** Any other web or mailto link: the system browser. */
  | 'browser'
  /** Anything else (file:, javascript:, custom schemes): goes nowhere. */
  | 'blocked'

export const DEFAULT_APP_URL = 'https://busy-bee.ai'

/** Hosts that serve the same app (one ingress). */
const SAME_APP_HOSTS: Record<string, string> = {
  'busy-bee.ai': 'app.busy-bee.ai',
  'app.busy-bee.ai': 'busy-bee.ai',
}

const GOOGLE_SIGN_IN_HOSTS = new Set(['accounts.google.com'])

/** The page the app opens. BUSY_BEE_URL points it at staging or a local dev server. */
export function appUrl(env: Record<string, string | undefined> = process.env): URL {
  return new URL(env.BUSY_BEE_URL || DEFAULT_APP_URL)
}

export function appOrigins(home: URL): Set<string> {
  const origins = new Set([home.origin])
  const sibling = SAME_APP_HOSTS[home.hostname]
  if (sibling) origins.add(new URL(`${home.protocol}//${sibling}`).origin)
  return origins
}

function parse(raw: string | null | undefined): URL | null {
  if (!raw) return null
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

export function destinationOf(raw: string, origins: Set<string>): Destination {
  const url = parse(raw)
  if (!url) return 'blocked'
  if (url.protocol === 'mailto:') return 'browser'
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'blocked'
  if (origins.has(url.origin)) return 'app'
  if (GOOGLE_SIGN_IN_HOSTS.has(url.hostname)) return 'google'
  const returnsTo = parse(url.searchParams.get('redirect_uri'))
  return returnsTo && origins.has(returnsTo.origin) ? 'sign-in' : 'browser'
}

/**
 * The link to share for a page (the app has no address bar to copy it from):
 * Busy Bee pages only, and never the desktop sign-in hand-off, whose address
 * carries a one-time code.
 */
export function pageLink(raw: string | null | undefined, origins: Set<string>): string | null {
  const url = parse(raw)
  if (!url || destinationOf(url.toString(), origins) !== 'app' || url.pathname.startsWith('/desktop/')) return null
  return url.toString()
}

/** Schemes the system may open for us: web pages and email. Never file:, javascript: or another app's scheme. */
export function opensExternally(raw: string): boolean {
  const url = parse(raw)
  return !!url && ['https:', 'http:', 'mailto:'].includes(url.protocol)
}

/** Google sign-in to Busy Bee itself (NextAuth's Google callback), as opposed to connecting a Google account to an integration. */
export function isGoogleSignIn(raw: string, origins: Set<string>): boolean {
  const url = parse(raw)
  if (!url || !GOOGLE_SIGN_IN_HOSTS.has(url.hostname)) return false
  const returnsTo = parse(url.searchParams.get('redirect_uri'))
  return !!returnsTo && origins.has(returnsTo.origin) && returnsTo.pathname === '/api/auth/callback/google'
}
