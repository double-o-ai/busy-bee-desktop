import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barInset, barInsetRight, findLabel, isDark, parseHexColor, splitWindow, titleBarHtml, toHex, TITLE_BAR_HEIGHT } from './title-bar'

test('the bar runs across the top and the page fills the rest', () => {
  assert.deepEqual(splitWindow({ width: 1360, height: 900 }), {
    bar: { x: 0, y: 0, width: 1360, height: TITLE_BAR_HEIGHT },
    page: { x: 0, y: TITLE_BAR_HEIGHT, width: 1360, height: 900 - TITLE_BAR_HEIGHT },
  })
  // A window squashed shorter than the bar never gets a negative page.
  assert.deepEqual(splitWindow({ width: 500, height: 20 }).page, { x: 0, y: 20, width: 500, height: 0 })
})

test("the Mac's window buttons get room, except in full screen where they're hidden", () => {
  assert.ok(barInset('darwin', false) > 70)
  assert.equal(barInset('darwin', true), 8)
  assert.equal(barInset('win32', false), 8)
})

test('the page reports colours as #rrggbb, and nothing else is believed', () => {
  assert.deepEqual(parseHexColor('#fbf8f3'), { r: 251, g: 248, b: 243 })
  assert.deepEqual(parseHexColor('#0A0A0F'), { r: 10, g: 10, b: 15 })
  for (const bad of ['#fff', 'fbf8f3', 'rgb(1, 2, 3)', '#fbf8f3; color: red', '', null, 42, { r: 1 }]) {
    assert.equal(parseHexColor(bad), null, String(bad))
  }
  assert.equal(toHex({ r: 251, g: 248, b: 3 }), '#fbf803')
})

test('icons go light on dark pages and dark on light ones', () => {
  for (const light of ['#ffffff', '#fbf8f3', '#f8faff', '#f59e0b']) assert.equal(isDark(parseHexColor(light)!), false, light)
  for (const dark of ['#111111', '#0a0a0f', '#0f0514', '#0a140a']) assert.equal(isDark(parseHexColor(dark)!), true, dark)
})

test('Back and Forward start disabled, with their shortcuts; only Windows gets a menu button', () => {
  const mac = titleBarHtml('darwin')
  const windows = titleBarHtml('win32')
  assert.match(mac, /<button id="back" title="Back \(⌘\[\)"[^>]* disabled>/)
  assert.match(mac, /<button id="forward" title="Forward \(⌘\]\)"[^>]* disabled>/)
  assert.match(windows, /<button id="back" title="Back \(Alt\+Left\)"/)
  assert.doesNotMatch(mac, /id="menu"/)
  assert.match(windows, /<button id="menu"/)
  // The bar's page loads nothing from anywhere.
  for (const html of [mac, windows]) assert.match(html, /Content-Security-Policy" content="default-src 'none';/)
})

test('the bar has a loading line and a Find box that starts hidden', () => {
  for (const platform of ['darwin', 'win32']) {
    const html = titleBarHtml(platform)
    assert.match(html, /<div id="progress" aria-hidden="true"><\/div>/)
    assert.match(html, /<form id="find" role="search" hidden>/)
    assert.match(html, /<input id="find-text" type="search" placeholder="Find in page" aria-label="Find in page"/)
    for (const id of ['find-previous', 'find-next', 'find-close']) assert.match(html, new RegExp(`<button id="${id}"`))
  }
  assert.match(titleBarHtml('darwin'), /title="Next \(⌘G\)"/)
  assert.match(titleBarHtml('win32'), /title="Next \(Enter\)"/)
})

test("Windows' window buttons get room at the right end", () => {
  assert.ok(barInsetRight('win32') >= 3 * 46)
  assert.equal(barInsetRight('darwin'), 8)
})

test('the Find box counts matches, says when there are none, and is blank before a search', () => {
  assert.equal(findLabel('bee', { active: 3, matches: 12 }), '3 of 12')
  assert.equal(findLabel('bee', { active: 0, matches: 0 }), 'No results')
  assert.equal(findLabel('', { active: 1, matches: 4 }), '')
  assert.equal(findLabel('bee', null), '')
})
