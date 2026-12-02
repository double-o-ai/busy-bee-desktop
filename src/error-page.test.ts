import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeLoadFailure, errorPageHtml } from './error-page'
import { appOrigins, appUrl } from './navigation'
import { titleBarHtml } from './title-bar'

const prod = appOrigins(appUrl({}))
const home = 'https://busy-bee.ai/'

test('offline says so, and keeps trying', () => {
  const failure = describeLoadFailure(-106, 'ERR_INTERNET_DISCONNECTED', home, prod)
  assert.equal(failure.title, "You're offline")
  assert.equal(failure.code, 'ERR_INTERNET_DISCONNECTED')
  assert.equal(failure.autoRetry, true)
})

test('Busy Bee not answering names Busy Bee; another site names its host', () => {
  assert.equal(describeLoadFailure(-102, 'ERR_CONNECTION_REFUSED', home, prod).title, "Can't reach Busy Bee")
  assert.equal(describeLoadFailure(-118, 'ERR_CONNECTION_TIMED_OUT', 'https://app.busy-bee.ai/tasks', prod).title, "Can't reach Busy Bee")
  assert.equal(describeLoadFailure(-105, 'ERR_NAME_NOT_RESOLVED', 'https://github.com/login/oauth/authorize', prod).title, "Can't find github.com")
  for (const code of [-105, -102, -118, -21]) assert.equal(describeLoadFailure(code, '', home, prod).autoRetry, true, String(code))
})

test("a bad certificate isn't retried on its own", () => {
  const failure = describeLoadFailure(-202, 'ERR_CERT_AUTHORITY_INVALID', home, prod)
  assert.equal(failure.title, "This connection isn't private")
  assert.equal(failure.autoRetry, false)
})

test('anything else still explains itself, with the error it got', () => {
  const failure = describeLoadFailure(-999, '', home, prod)
  assert.equal(failure.title, "This page didn't load")
  assert.match(failure.detail, /Error -999/)
  assert.equal(failure.autoRetry, false)
})

test('the error page loads nothing from anywhere, and has a Try Again button', () => {
  const html = errorPageHtml()
  assert.match(html, /Content-Security-Policy" content="default-src 'none';/)
  assert.match(html, /<button id="retry" type="button">Try Again<\/button>/)
})

test("the pages' scripts never redeclare what their preloads expose (a SyntaxError that stops the whole script)", () => {
  assert.doesNotMatch(errorPageHtml(), /\b(const|let|var|function|class)\s+errorPage\b/)
  for (const platform of ['darwin', 'win32']) assert.doesNotMatch(titleBarHtml(platform), /\b(const|let|var|function|class)\s+titleBar\b/)
})
