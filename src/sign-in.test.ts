import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { browserSignInUrl, finishSignInUrl, newSignInRequest, parseSignInCallback, SIGN_IN_TTL_MS, takeSignInRequest } from './sign-in'

const home = new URL('https://busy-bee.ai')
const code = 'c'.repeat(43)

test('a sign-in request carries the S256 challenge of a verifier only the app keeps', () => {
  const request = newSignInRequest()
  assert.equal(request.challenge, createHash('sha256').update(request.verifier).digest('base64url'))
  assert.match(request.state, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(newSignInRequest().state, request.state)
})

test('the browser gets the state and challenge, never the verifier', () => {
  const request = newSignInRequest()
  const url = new URL(browserSignInUrl(home, request, 'google'))
  assert.equal(url.origin + url.pathname, 'https://busy-bee.ai/desktop/sign-in')
  assert.deepEqual(Object.fromEntries(url.searchParams), { provider: 'google', state: request.state, challenge: request.challenge })
  assert.ok(!url.toString().includes(request.verifier))
})

test('only busybee://auth with a well-formed code and state is a callback', () => {
  const state = 's'.repeat(43)
  assert.deepEqual(parseSignInCallback(`busybee://auth?code=${code}&state=${state}`), { code, state })
  assert.deepEqual(parseSignInCallback(`busybee://auth/?code=${code}&state=${state}`), { code, state })
  for (const bad of [
    `https://auth?code=${code}&state=${state}`,
    `busybee://evil?code=${code}&state=${state}`,
    `busybee://auth?code=${code}`,
    `busybee://auth?code=short&state=${state}`,
    `busybee://auth?code=${code}&state=${'s'.repeat(42)}%2F`,
    'not a url',
  ]) {
    assert.equal(parseSignInCallback(bad), null, bad)
  }
})

test('a callback answers a sign-in this app started, once, within ten minutes', () => {
  const now = 1_000_000
  const mine = newSignInRequest(now)
  const old = newSignInRequest(now - SIGN_IN_TTL_MS - 1)
  const pending = new Map([[mine.state, mine], [old.state, old]])
  assert.equal(takeSignInRequest(pending, 'someone-elses-state', now), null)
  assert.equal(pending.has(old.state), false, 'expired requests are dropped')
  assert.equal(takeSignInRequest(pending, mine.state, now), mine)
  assert.equal(takeSignInRequest(pending, mine.state, now), null)
  const late = newSignInRequest(now)
  assert.equal(takeSignInRequest(new Map([[late.state, late]]), late.state, now + SIGN_IN_TTL_MS + 1), null)
})

test('the code and verifier go to the finish page in the fragment, which never reaches a server', () => {
  const url = new URL(finishSignInUrl(home, code, 'v'.repeat(43)))
  assert.equal(url.origin + url.pathname, 'https://busy-bee.ai/desktop/finish')
  assert.equal(url.search, '')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(url.hash.slice(1))), { code, verifier: 'v'.repeat(43) })
})
