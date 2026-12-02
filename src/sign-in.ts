/**
 * Signing in with Google through the browser. Google refuses its sign-in pages
 * inside desktop apps, so the app opens /desktop/sign-in in the person's
 * browser with a PKCE challenge, and the browser hands a one-time code back on
 * busybee://auth. Pure, so it's tested without Electron (sign-in.test.ts).
 */
import { createHash, randomBytes } from 'node:crypto'

export const CALLBACK_SCHEME = 'busybee'

/** How long the app waits for the browser to hand a sign-in back. */
export const SIGN_IN_TTL_MS = 10 * 60_000

export type SignInRequest = { state: string; verifier: string; challenge: string; startedAt: number }

/** base64url, 43–128 characters, as the server issues and checks them (RFC 7636 §4.1). */
const TOKEN = /^[A-Za-z0-9_-]{43,128}$/

export function newSignInRequest(now = Date.now()): SignInRequest {
  const verifier = randomBytes(32).toString('base64url')
  return {
    state: randomBytes(32).toString('base64url'),
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    startedAt: now,
  }
}

/** The page that signs the person in, in their own browser. */
export function browserSignInUrl(home: URL, request: SignInRequest, provider: 'google'): string {
  const url = new URL('/desktop/sign-in', home)
  url.search = new URLSearchParams({ provider, state: request.state, challenge: request.challenge }).toString()
  return url.toString()
}

/** busybee://auth?code=…&state=… from the browser, or null for anything else. */
export function parseSignInCallback(raw: string): { code: string; state: string } | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== `${CALLBACK_SCHEME}:` || url.host !== 'auth') return null
  const code = url.searchParams.get('code') ?? ''
  const state = url.searchParams.get('state') ?? ''
  return TOKEN.test(code) && TOKEN.test(state) ? { code, state } : null
}

/** The sign-in this callback answers, once: only one this app started, and not too long ago. */
export function takeSignInRequest(pending: Map<string, SignInRequest>, state: string, now = Date.now()): SignInRequest | null {
  const request = pending.get(state)
  pending.delete(state)
  for (const [key, other] of pending) if (now - other.startedAt > SIGN_IN_TTL_MS) pending.delete(key)
  return request && now - request.startedAt <= SIGN_IN_TTL_MS ? request : null
}

/** The page, in the app's own window, that trades the code for a session. The fragment never reaches a server. */
export function finishSignInUrl(home: URL, code: string, verifier: string): string {
  const url = new URL('/desktop/finish', home)
  url.hash = new URLSearchParams({ code, verifier }).toString()
  return url.toString()
}
