import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appOrigins, appUrl, destinationOf, isGoogleSignIn, opensExternally, pageLink } from './navigation'

const prod = appOrigins(appUrl({}))
const callback = encodeURIComponent('https://busy-bee.ai/api/auth/callback/github')

test('Busy Bee stays in the window, on either host', () => {
  assert.equal(destinationOf('https://busy-bee.ai/tasks/1', prod), 'app')
  assert.equal(destinationOf('https://app.busy-bee.ai/projects', prod), 'app')
})

test('lookalikes and plain http are not Busy Bee', () => {
  assert.equal(destinationOf('https://busy-bee.ai.evil.example/', prod), 'browser')
  assert.equal(destinationOf('https://evil-busy-bee.ai/', prod), 'browser')
  assert.equal(destinationOf('http://busy-bee.ai/', prod), 'browser')
})

test('an OAuth request that returns to Busy Bee is a sign-in; one that returns elsewhere is not', () => {
  assert.equal(destinationOf(`https://github.com/login/oauth/authorize?client_id=x&redirect_uri=${callback}`, prod), 'sign-in')
  const elsewhere = encodeURIComponent('https://busy-bee.ai.evil.example/callback')
  assert.equal(destinationOf(`https://github.com/login/oauth/authorize?redirect_uri=${elsewhere}`, prod), 'browser')
})

test('Google never loads in the window, even when it would return to Busy Bee', () => {
  assert.equal(destinationOf(`https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=${callback}`, prod), 'google')
})

test('other links open in the browser; other schemes go nowhere', () => {
  assert.equal(destinationOf('https://docs.github.com/en', prod), 'browser')
  assert.equal(destinationOf('mailto:hello@example.com', prod), 'browser')
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'busybee://open', 'smb://host/share', 'not a url', '']) {
    assert.equal(destinationOf(url, prod), 'blocked', url)
  }
})

test('BUSY_BEE_URL points the app somewhere else, and only there', () => {
  const local = appOrigins(appUrl({ BUSY_BEE_URL: 'http://localhost:3100' }))
  assert.equal(destinationOf('http://localhost:3100/v3', local), 'app')
  assert.equal(destinationOf('https://busy-bee.ai/', local), 'browser')
})

test('Google sign-in to Busy Bee is told apart from connecting a Google account', () => {
  const signIn = encodeURIComponent('https://busy-bee.ai/api/auth/callback/google')
  const connect = encodeURIComponent('https://busy-bee.ai/api/integrations/google/callback')
  const elsewhere = encodeURIComponent('https://evil.example/api/auth/callback/google')
  assert.equal(isGoogleSignIn(`https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=${signIn}`, prod), true)
  assert.equal(isGoogleSignIn(`https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=${connect}`, prod), false)
  assert.equal(isGoogleSignIn(`https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=${elsewhere}`, prod), false)
  assert.equal(isGoogleSignIn(`https://github.com/login/oauth/authorize?redirect_uri=${signIn}`, prod), false)
})

test("a page's link is shared only for Busy Bee pages, never the sign-in hand-off", () => {
  assert.equal(pageLink('https://busy-bee.ai/v3/projects?view=board', prod), 'https://busy-bee.ai/v3/projects?view=board')
  assert.equal(pageLink('https://app.busy-bee.ai/tasks/1#log', prod), 'https://app.busy-bee.ai/tasks/1#log')
  for (const url of ['https://busy-bee.ai/desktop/finish#code=abc&verifier=xyz', 'https://busy-bee.ai/desktop/sign-in?state=s', 'https://github.com/login', 'about:blank', '', null, undefined]) {
    assert.equal(pageLink(url, prod), null, String(url))
  }
})

test('only web pages and email open outside the app', () => {
  for (const url of ['https://github.com/x', 'http://example.com', 'mailto:hello@example.com']) assert.equal(opensExternally(url), true, url)
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'busybee://auth?code=1', 'smb://host/share', 'not a url']) {
    assert.equal(opensExternally(url), false, url)
  }
})
