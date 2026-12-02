// Drives the Busy Bee desktop app end to end over the DevTools protocol: its three pages
// (the Busy Bee page, the title bar, the error page) on --remote-debugging-port, and the
// main process on --inspect, against a stand-in Busy Bee (server.mjs) it takes down and
// brings back. The window is invisible (--e2e), so nobody at the computer is disturbed, and
// the real clipboard and native menus are never touched (both are swapped for recorders).
//
//   npm run e2e                                                   # this checkout (out/), unpackaged
//   node e2e/drive.mjs "release/mac-universal/Busy Bee.app/Contents/MacOS/Busy Bee"   # a packaged Mac build
//   node e2e/drive.mjs "release/win-unpacked/Busy Bee.exe"                            # a packaged Windows build
//
// CI runs it on every build, on a Mac and on Windows (.github/workflows/build.yml).
// Screenshots go to $TMPDIR/busy-bee-e2e (or the second argument).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Not URL.pathname: on Windows that's /C:/…, which isn't a path.
const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.dirname(here)
// The app under test runs on this computer, so this is its platform too.
const MAC = process.platform === 'darwin'
const packaged = process.argv[2]
// The electron package resolves to its binary's path.
const ELECTRON = packaged ? path.resolve(packaged) : createRequire(import.meta.url)('electron')
const OUT = process.argv[3] ?? path.join(os.tmpdir(), 'busy-bee-e2e')
const APP_DIR = packaged ? undefined : repo
const SERVER_PORT = 3977
const CDP = 9333
const INSPECT = 9334
const ORIGIN = `http://127.0.0.1:${SERVER_PORT}`
fs.mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
for (const port of [SERVER_PORT, CDP, INSPECT]) {
  const busy = await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, (error) => error.cause?.code !== 'ECONNREFUSED')
  if (busy) {
    console.error(`port ${port} is in use: is another e2e run (or a Busy Bee with a debug port) still open?`)
    process.exit(2)
  }
}
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `   [${detail}]` : ''}`)
}
async function waitFor(probe, { timeout = 10_000, every = 100 } = {}) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    try {
      const value = await probe()
      if (value) return value
    } catch {}
    await sleep(every)
  }
  return false
}

class Session {
  /** Every session opened, so the run can hang up on all of them before it stops the app. */
  static all = []
  static async open(url) {
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => {
      ws.onopen = resolve
      ws.onerror = reject
    })
    const session = new Session(ws)
    Session.all.push(session)
    return session
  }
  constructor(ws) {
    this.ws = ws
    this.next = 0
    this.pending = new Map()
    ws.onmessage = (message) => {
      const data = JSON.parse(message.data)
      if (data.id && this.pending.has(data.id)) {
        this.pending.get(data.id)(data)
        this.pending.delete(data.id)
      }
    }
  }
  send(method, params = {}) {
    const id = ++this.next
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve) => this.pending.set(id, resolve))
  }
  async eval(expression, userGesture = false) {
    const reply = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture })
    if (reply.error) throw new Error(reply.error.message)
    if (reply.result.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'exception')
    return reply.result.result.value
  }
}

let server
async function startServer() {
  server = spawn(process.execPath, [path.join(here, 'server.mjs'), String(SERVER_PORT)], { stdio: 'ignore' })
  return waitFor(async () => (await fetch(`${ORIGIN}/b`)).ok)
}
async function stopServer() {
  server.kill()
  return waitFor(async () => {
    try {
      await fetch(`${ORIGIN}/b`)
      return false
    } catch {
      return true
    }
  })
}

if (!(await startServer())) {
  console.error(`the stand-in Busy Bee (e2e/server.mjs) didn't start on port ${SERVER_PORT}`)
  server.kill()
  process.exit(2)
}
const LOG = path.join(OUT, 'electron.log')
const log = fs.openSync(LOG, 'w')
// The invisible window can sit under other windows; without the first three, Chromium treats it
// as hidden there and stops rendering it (stale screenshots, and find-in-page that finds nothing).
// The mock keychain keeps a Mac run from asking for, or waiting on, the login keychain (as on CI).
const chromium = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--use-mock-keychain']
const args = [`--inspect=${INSPECT}`, `--remote-debugging-port=${CDP}`, ...chromium, ...(APP_DIR ? [APP_DIR] : []), '--e2e']
const app = spawn(ELECTRON, args, { env: { ...process.env, BUSY_BEE_URL: ORIGIN }, stdio: ['ignore', log, log] })
console.log(`app pid ${app.pid}, server pid ${server.pid}`)

let userData
try {
  // The three renderer targets, told apart by what's in them. A first launch can be slow:
  // Windows scans a new app's files, and Rosetta translates an Intel app before it runs.
  const page = await waitFor(async () => {
    const targets = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()
    const target = targets.find((t) => t.type === 'page' && t.url.startsWith(ORIGIN))
    return target && Session.open(target.webSocketDebuggerUrl)
  }, { timeout: 60_000, every: 250 })
  if (!page) throw new Error('the Busy Bee page never appeared')
  let bar
  let errorPage
  // The title bar and the error page are data: pages; wait until both have loaded.
  await waitFor(async () => {
    for (const target of (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).filter((t) => t.url.startsWith('data:'))) {
      const session = await Session.open(target.webSocketDebuggerUrl)
      if (!bar && (await session.eval(`!!document.getElementById('back')`))) bar = session
      else if (!errorPage && (await session.eval(`!!document.getElementById('retry')`))) errorPage = session
      else session.ws.close()
    }
    return bar && errorPage
  }, { timeout: 15_000, every: 250 })
  const mainTarget = (await (await fetch(`http://127.0.0.1:${INSPECT}/json/list`)).json())[0]
  const main = await Session.open(mainTarget.webSocketDebuggerUrl)
  await main.eval(`globalThis.__e = process.mainModule.require('electron'); true`)
  userData = await main.eval(`__e.app.getPath('userData')`)
  check('the page, the title bar and the error page are all there', page && bar && errorPage)

  const views = `__e.BaseWindow.getAllWindows()[0].contentView.children`
  const errorShown = () => main.eval(`${views}[1].getVisible()`)
  const where = () => page.eval('location.pathname')
  const barState = () => bar.eval(`({ back: !document.getElementById('back').disabled, forward: !document.getElementById('forward').disabled, loading: document.documentElement.classList.contains('loading') })`)
  const clickMenu = (top, label) =>
    main.eval(`(() => { const top = __e.Menu.getApplicationMenu().items.find((i) => i.label === ${JSON.stringify(top)}); top.submenu.items.find((i) => i.label === ${JSON.stringify(label)}).click(); return true })()`)
  async function screenshot(name) {
    const png = await main.eval(`(async () => {
      const [pageView, errorView, barView] = ${views}
      const lower = errorView.getVisible() ? errorView : pageView
      const [top, bottom] = await Promise.all([barView.webContents.capturePage(), lower.webContents.capturePage()])
      const scaleFactor = bottom.getScaleFactors()[0] ?? 1
      const [a, b] = [top.toBitmap({ scaleFactor }), bottom.toBitmap({ scaleFactor })]
      const width = Math.round(bottom.getSize().width * scaleFactor)
      const height = (a.length + b.length) / 4 / width
      const image = Number.isInteger(height) && a.length % (4 * width) === 0 ? __e.nativeImage.createFromBitmap(Buffer.concat([a, b]), { width, height, scaleFactor }) : bottom
      return image.toPNG().toString('base64')
    })()`)
    const file = path.join(OUT, name)
    fs.writeFileSync(file, Buffer.from(png, 'base64'))
    console.log(`      screenshot ${file}`)
  }

  await waitFor(async () => (await page.eval('document.readyState')) === 'complete')
  await waitFor(async () => !(await barState()).loading)
  check('on launch there is nowhere to go back or forward to', JSON.stringify(await barState()) === JSON.stringify({ back: false, forward: false, loading: false }))
  await screenshot('1-launch.png')

  // Back and Forward
  await page.eval(`document.getElementById('to-a').click()`, true)
  await waitFor(async () => (await where()) === '/a')
  check('after following a link, ← lights up', (await waitFor(async () => (await barState()).back)) === true)
  await bar.eval(`document.getElementById('back').click()`)
  check('← goes back', await waitFor(async () => (await where()) === '/'))
  check('…and then → lights up', await waitFor(async () => (await barState()).forward))
  await bar.eval(`document.getElementById('forward').click()`)
  check('→ goes forward', await waitFor(async () => (await where()) === '/a'))
  await clickMenu('History', 'Back')
  check('History → Back works too', await waitFor(async () => (await where()) === '/'))

  // The loading line
  await page.eval(`document.getElementById('to-slow').click()`, true)
  check('the loading line shows while a page loads', await waitFor(async () => (await barState()).loading, { timeout: 2500 }))
  await sleep(700)
  await screenshot('2-loading.png')
  await waitFor(async () => (await where()) === '/slow', { timeout: 8000 })
  check('…and goes once it has loaded', await waitFor(async () => !(await barState()).loading))
  await clickMenu('History', 'Home')
  await waitFor(async () => (await where()) === '/')
  await waitFor(async () => (await page.eval('document.readyState')) === 'complete')

  // Find
  const findCount = () => bar.eval(`document.getElementById('find-count').value`)
  await main.eval(`(() => { globalThis.__finds = []; __e.webContents.getAllWebContents().find((w) => w.getURL().startsWith(${JSON.stringify(ORIGIN)})).on('found-in-page', (_e, r) => globalThis.__finds.push([r.activeMatchOrdinal, r.matches, r.finalUpdate, r.requestId])); return true })()`)
  await clickMenu('Edit', 'Find…')
  check('Edit → Find opens the Find box', await waitFor(() => bar.eval(`!document.getElementById('find').hidden`)))
  await bar.eval(`(() => { const t = document.getElementById('find-text'); t.value = 'bee'; t.dispatchEvent(new Event('input')); return true })()`)
  const first = await waitFor(async () => /^\d+ of \d+$/.test(await findCount()) && findCount())
  check('typing finds the matches', /^1 of \d+$/.test(first), first)
  if (!first) {
    const seen = { visibility: await page.eval('document.visibilityState'), label: await findCount(), results: await main.eval('globalThis.__finds') }
    console.log(`      found-in-page so far: ${JSON.stringify(seen)}`)
  }
  await clickMenu('Edit', 'Find Next')
  const second = await waitFor(async () => (await findCount()) !== first && findCount())
  check(`Find Next (${MAC ? '⌘G' : 'Ctrl+G'}) steps to the next one`, /^2 of \d+$/.test(second), second)
  await screenshot('3-find.png')
  await bar.eval(`document.getElementById('find-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }))`)
  const back1 = await waitFor(async () => /^1 of/.test(await findCount()) && findCount())
  check('Shift+Enter steps back', !!back1, back1)
  await bar.eval(`(() => { const t = document.getElementById('find-text'); t.value = 'zebra'; t.dispatchEvent(new Event('input')); return true })()`)
  check('no match says so', await waitFor(async () => (await findCount()) === 'No results'))
  await bar.eval(`document.getElementById('find-close').click()`)
  check('closing hides the Find box', await waitFor(() => bar.eval(`document.getElementById('find').hidden`)))

  // Copy Link. The app's clipboard write is swapped for a recorder, so the real clipboard is never touched.
  await main.eval(`(() => { globalThis.__writeText ??= __e.clipboard.writeText; __e.clipboard.writeText = async (text) => { globalThis.__copied = text }; return true })()`)
  await clickMenu('History', 'Copy Link')
  const notice = await waitFor(() => bar.eval(`document.getElementById('notice').classList.contains('shown') && document.getElementById('notice').textContent`), { timeout: 1500 })
  await screenshot('4-link-copied.png')
  const copied = await main.eval(`globalThis.__copied`)
  check('History → Copy Link copies the page link', copied === `${ORIGIN}/`, copied)
  check('…and the title bar says so', notice === 'Link copied', String(notice))
  check('…for a moment', await waitFor(() => bar.eval(`!document.getElementById('notice').classList.contains('shown')`), { timeout: 3000 }))

  // Right-click menus: popup() is swapped for a recorder, so no native menu opens.
  await main.eval(`(() => { globalThis.__popup ??= __e.Menu.prototype.popup; __e.Menu.prototype.popup = function () { globalThis.__menu = this }; return true })()`)
  async function rightClick(selector, prepare = '') {
    await main.eval(`globalThis.__menu = null; true`)
    const point = await page.eval(`(() => { ${prepare}; const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.left + Math.min(12, r.width / 2)), y: Math.round(r.top + r.height / 2) } })()`)
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'right', buttons: 2, clickCount: 1 })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'right', buttons: 0, clickCount: 1 })
    await waitFor(() => main.eval(`!!globalThis.__menu`), { timeout: 3000 })
    return main.eval(`(globalThis.__menu?.items ?? []).map((i) => i.type === 'separator' ? '—' : i.label + (i.enabled ? '' : ' (off)')).join(' | ')`)
  }
  const onPage = await rightClick('#blank')
  check('right-click on the page: Back, Forward, Reload, the page link', onPage.startsWith('Back | Forward (off) | Reload | — | Copy Page Link | Open Page in Browser'), onPage)
  const onLink = await rightClick('#external')
  check('right-click on a link: open it in the browser, or copy it', onLink.startsWith('Open Link in Browser | Copy Link'), onLink)
  const onEmail = await rightClick('#email')
  check('right-click on an email link: send, or copy the address', onEmail.startsWith('Send Email | Copy Email Address'), onEmail)
  const onField = await rightClick('#notes', `document.getElementById('notes').focus()`)
  // Paste and Match Style and Look Up are Mac things: there, and only there.
  check(
    `right-click in a text field: the edit commands${MAC ? ', with Paste and Match Style' : ''}`,
    /Undo.*Redo.*Cut.*Copy.*Paste.*Select All/.test(onField) && onField.includes('Paste and Match Style') === MAC,
    onField,
  )
  const onImage = await rightClick('#logo')
  check('right-click on an image: copy it, or save it', onImage.startsWith('Copy Image | Save Image As…'), onImage)
  const onText = await rightClick('#text', `const range = document.createRange(); range.selectNodeContents(document.getElementById('text')); getSelection().removeAllRanges(); getSelection().addRange(range)`)
  check(
    `right-click on selected text: Copy${MAC ? ', and Look Up' : ''}`,
    MAC ? onText.startsWith('Copy | Look Up “Every bee in the hive h…”') : onText.startsWith('Copy') && !onText.includes('Look Up'),
    onText,
  )
  // Picking items: Copy Link from a link's menu, then Back from the page's.
  await rightClick('#external')
  await main.eval(`globalThis.__copied = null; globalThis.__menu.items.find((i) => i.label === 'Copy Link').click(); true`)
  const linkCopied = await waitFor(() => main.eval(`globalThis.__copied`))
  check("picking a link's Copy Link copies that link", linkCopied === 'https://github.com/double-o-ai', String(linkCopied))
  await page.eval(`getSelection().removeAllRanges(); document.getElementById('to-a').click()`, true)
  await waitFor(async () => (await where()) === '/a')
  await rightClick('body')
  await main.eval(`globalThis.__menu.items.find((i) => i.label === 'Back').click(); true`)
  check("picking the menu's Back goes back", await waitFor(async () => (await where()) === '/'))
  await main.eval(`__e.Menu.prototype.popup = globalThis.__popup; __e.clipboard.writeText = globalThis.__writeText; true`)

  // The error page
  await stopServer()
  await page.eval(`location.href = '/b'`, true)
  check("when Busy Bee can't be reached, the error page shows", await waitFor(errorShown))
  const title = await waitFor(() => errorPage.eval(`document.getElementById('title').textContent`))
  check('…and says what happened', title === "Can't reach Busy Bee", `${title} / ${await errorPage.eval(`document.getElementById('code').textContent`)}`)
  check('…with the loading line gone', !(await barState()).loading)
  await screenshot('5-error.png')
  await startServer()
  await errorPage.eval(`document.getElementById('retry').click()`)
  check('Try Again loads the page once Busy Bee is back, and the error page goes', await waitFor(async () => !(await errorShown()) && (await where()) === '/b'))
  await stopServer()
  await page.eval(`location.href = '/a'`, true)
  await waitFor(errorShown)
  await startServer()
  const started = Date.now()
  const recovered = await waitFor(async () => !(await errorShown()) && (await where()) === '/a', { timeout: 25_000, every: 500 })
  check('…and it tries again by itself', recovered, `${Math.round((Date.now() - started) / 1000)}s`)
} catch (error) {
  check('the run finished', false, error.stack)
} finally {
  // Hang up first: while a debugger is attached, the app waits for it to go before it exits.
  for (const session of Session.all) session.ws.close()
  // The app deletes its throwaway profile as it quits, but Chromium writes a file or two into it
  // after that, so delete it again once the app has really gone; Windows won't delete a file
  // that's still open, so retry, and never fail a run over a temp folder.
  const exited = app.exitCode !== null || app.signalCode !== null ? Promise.resolve() : new Promise((resolve) => app.once('exit', resolve))
  app.kill()
  server?.kill()
  await Promise.race([exited, sleep(15_000)])
  if (userData && path.basename(userData).startsWith('busy-bee-test-')) {
    try {
      fs.rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch (error) {
      console.log(`      couldn't delete the test profile ${userData}: ${error.message}`)
    }
  }
  const failed = results.filter((result) => !result.ok)
  // A failed run shows what the app said, so a CI log is enough to see why.
  if (failed.length) console.log(`\n--- ${LOG}\n${fs.readFileSync(LOG, 'utf8').split('\n').slice(-60).join('\n')}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  process.exit(failed.length ? 1 : 0)
}
