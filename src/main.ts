/**
 * Busy Bee for Mac and Windows: a native window around the hosted app.
 *
 * The app is the website (BUSY_BEE_URL, default https://busy-bee.ai), so every
 * web deploy reaches desktop users without a desktop release. This process
 * adds what a browser tab can't: its own dock/taskbar app, native
 * notifications and a badge (preload.ts), and a navigation policy
 * (navigation.ts) that keeps Busy Bee in the window and sends everything else
 * to the system browser. With no browser around it, it also stands in for the
 * browser's own parts: a title bar with Back, Forward, a loading line and Find
 * (title-bar.ts), right-click menus (context-menu.ts), an error page with Try
 * Again (error-page.ts), and History → Copy Link for the missing address bar.
 */
import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  ContextMenuParams,
  dialog,
  ipcMain,
  IpcMainEvent,
  IpcMainInvokeEvent,
  Menu,
  MenuItemConstructorOptions,
  MessageBoxOptions,
  NativeImage,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  session,
  shell,
  WebContents,
  WebContentsView,
} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { parseBadgeCount, parseNotification } from './bridge'
import { ContextAction, contextMenuItems } from './context-menu'
import { describeLoadFailure, ErrorPageState, errorPageHtml, LoadFailure } from './error-page'
import { buildMenu } from './menu'
import { appOrigins, appUrl, destinationOf, isGoogleSignIn, opensExternally, pageLink } from './navigation'
import {
  browserSignInUrl,
  CALLBACK_SCHEME,
  finishSignInUrl,
  newSignInRequest,
  parseSignInCallback,
  SignInRequest,
  takeSignInRequest,
} from './sign-in'
import {
  barInset,
  barInsetRight,
  findLabel,
  isDark,
  parseHexColor,
  Rgb,
  splitWindow,
  titleBarHtml,
  TitleBarState,
  toHex,
  TITLE_BAR_HEIGHT,
  TRAFFIC_LIGHTS,
} from './title-bar'
import { restoreWindowState, saveWindowState } from './window-state'

const HOME = appUrl()
const ORIGINS = appOrigins(HOME)
/** What Busy Bee pages may ask for (the mic is for dictation). Anything else, or any other site, is refused. */
const PERMISSIONS = new Set(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'])
/** `--smoke=<file.png>`: load Busy Bee, save a screenshot, print where it landed, quit. */
const SMOKE_FILE = process.argv.find((arg) => arg.startsWith('--smoke='))?.slice('--smoke='.length)
/** `--e2e`: load Busy Bee and stay open, for a test to drive over the DevTools protocol (`--remote-debugging-port`). */
const TEST_RUN = !!SMOKE_FILE || process.argv.includes('--e2e')
// A test run gets a throwaway profile, so it never shares storage with an open Busy Bee,
// and an invisible window that never takes the keyboard, so it never gets in the way of anyone at the Mac.
if (TEST_RUN) {
  const profile = fs.mkdtempSync(path.join(app.getPath('temp'), 'busy-bee-test-'))
  app.setPath('userData', profile)
  app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }))
}

let mainWindow: BaseWindow | null = null
/** The Busy Bee page in the main window, under the title bar. */
let mainPage: WebContents | null = null
let titleBar: WebContents | null = null
/** Laid over the page when it doesn't load (error-page.ts); hidden otherwise. */
let errorView: WebContentsView | null = null
let errorPage: WebContents | null = null
/** The main window's page is loading a new document: the title bar shows its loading line. */
let loading = false
type Failure = { url: string; failure: LoadFailure }
/** How the load in progress failed, if it has; when loading stops it becomes what the error page shows. */
let loadFailure: Failure | null = null
let shownFailure: Failure | null = null
/** The title bar's Find box is open, and what it last looked for. */
let findOpen = false
let findQuery = ''
/** Where the keyboard was last, so bringing the window forward puts it back there. */
let keyboardIn: 'page' | 'bar' = 'page'
/** The title bar's colour: the top of the page, as the page last reported it (preload.ts). */
let barColor: Rgb = nativeTheme.shouldUseDarkColors ? { r: 0x11, g: 0x11, b: 0x11 } : { r: 0xff, g: 0xff, b: 0xff }
let quitting = false
let googleNoticeOpen = false
/** Pages part-way through a sign-in on another site (GitHub, Slack…). They stay in their window until back on Busy Bee. */
const signingIn = new WeakSet<WebContents>()
/** Electron drops the click handler of a notification that gets garbage-collected, so hold each one until it's used. */
const liveNotifications = new Set<Notification>()
/** Google sign-ins waiting for the browser to hand them back, by state (sign-in.ts). */
const pendingSignIns = new Map<string, SignInRequest>()
/** Set once this Busy Bee has the browser sign-in page (a deploy can add it while the app is open). */
let browserSignIn = false
/** busybee:// links that arrived before the window existed (a link can launch the app). */
const earlyCallbacks: string[] = []

const isAppUrl = (url: string | undefined): url is string => !!url && destinationOf(url, ORIGINS) === 'app'

/** The Busy Bee page to hand the browser: this one, else the main window's, else Home. Never a sign-in hand-off (pageLink). */
function currentAppPage(contents?: WebContents): string {
  for (const url of [contents?.getURL(), mainPage?.getURL()]) {
    const link = pageLink(url, ORIGINS)
    if (link) return link
  }
  return HOME.toString()
}

function go(contents: WebContents | null | undefined, step: 'back' | 'forward') {
  const history = contents?.navigationHistory
  if (step === 'back' && history?.canGoBack()) history.goBack()
  if (step === 'forward' && history?.canGoForward()) history.goForward()
}

/** "Link copied" and the like, in the middle of the title bar. */
function showNotice(text: string) {
  if (titleBar && !titleBar.isDestroyed()) titleBar.send('title-bar:notice', text)
}

/** Copy text, then say so in the title bar when it's the main window's page that asked (a pop-up has no bar). */
function copyText(text: string, from: WebContents | undefined, notice: string) {
  clipboard.writeText(text).then(
    () => from === mainPage && showNotice(notice),
    () => shell.beep(),
  )
}

/** Put the keyboard back where it was: the Find box if it was there, the error page if one is up, else the page. */
function focusKeyboard() {
  if (findOpen && keyboardIn === 'bar') titleBar?.focus()
  else if (shownFailure) errorPage?.focus()
  else mainPage?.focus()
}

/** Windows draws its minimise, maximise and close buttons over the bar's right end, in the bar's colours. */
const windowControls = (color: Rgb) => ({
  color: toHex(color),
  symbolColor: isDark(color) ? '#e8e8e8' : '#3c3c3c',
  height: TITLE_BAR_HEIGHT,
})

function createMainWindow(): BaseWindow {
  const state = restoreWindowState()
  const background = toHex(barColor)
  const win = new BaseWindow({
    ...state.bounds,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Busy Bee',
    backgroundColor: background,
    // Busy Bee draws its own title bar (title-bar.ts). The Mac keeps its window buttons in it.
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: TRAFFIC_LIGHTS } : { titleBarOverlay: windowControls(barColor) }),
  })
  const page = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      additionalArguments: [`--busy-bee-desktop=${app.getVersion()}`],
    },
  })
  const bar = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'title-bar-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  const failed = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'error-page-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  // The error page lies over the page, under nothing: the bar sits above both.
  for (const view of [page, failed, bar]) {
    view.setBackgroundColor(background)
    win.contentView.addChildView(view)
  }
  failed.setVisible(false)
  mainPage = page.webContents
  titleBar = bar.webContents
  errorView = failed
  errorPage = failed.webContents

  const layout = () => {
    const bounds = splitWindow(win.getContentBounds())
    bar.setBounds(bounds.bar)
    page.setBounds(bounds.page)
    failed.setBounds(bounds.page)
    updateTitleBar()
  }
  layout()
  win.on('resize', layout)
  win.on('enter-full-screen', layout)
  win.on('leave-full-screen', layout)

  page.webContents.on('did-navigate', updateTitleBar)
  page.webContents.on('did-navigate-in-page', () => {
    updateTitleBar()
    page.webContents.send('busy-bee:measure-top-color')
  })
  page.webContents.on('page-title-updated', (_event, title) => win.setTitle(title))
  // A new document starting to load (not a route change inside the page, and not a frame in it): show the loading line.
  page.webContents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    loading = true
    loadFailure = null
    // Matches from the page being left are gone.
    if (findOpen) bar.webContents.send('title-bar:find-result', '')
    updateTitleBar()
    updateErrorPage()
  })
  page.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    // -3 is a navigation cancelled on purpose: by this app's link policy, or by a newer navigation.
    if (isMainFrame && code !== -3) loadFailure = { url, failure: describeLoadFailure(code, description, url, ORIGINS) }
  })
  page.webContents.on('did-stop-loading', () => {
    loading = false
    shownFailure = loadFailure
    updateTitleBar()
    updateErrorPage()
  })
  page.webContents.on('found-in-page', (_event, result) => {
    bar.webContents.send('title-bar:find-result', findLabel(findQuery, { active: result.activeMatchOrdinal, matches: result.matches }))
  })
  bar.webContents.on('did-finish-load', updateTitleBar)
  failed.webContents.on('did-finish-load', updateErrorPage)
  // The keyboard belongs to the page: clicking the bar hands it back, unless it's going to the Find box.
  page.webContents.on('focus', () => {
    keyboardIn = 'page'
  })
  bar.webContents.on('focus', () => {
    if (findOpen) keyboardIn = 'bar'
    else focusKeyboard()
  })
  win.on('focus', () => {
    win.flashFrame(false)
    focusKeyboard()
  })
  // Windows: the back and forward buttons on a mouse.
  win.on('app-command', (_event, command) => {
    if (command === 'browser-backward') go(page.webContents, 'back')
    if (command === 'browser-forward') go(page.webContents, 'forward')
  })
  // Mac: a three-finger swipe, when the trackpad's "Swipe between pages" is set to two or three fingers.
  win.on('swipe', (_event, direction) => {
    if (direction === 'right') go(page.webContents, 'back')
    if (direction === 'left') go(page.webContents, 'forward')
  })
  win.on('close', (event) => {
    if (!TEST_RUN) saveWindowState(win)
    // A Mac app keeps running with its window closed. Hiding instead of closing keeps the page, and its notifications, alive.
    if (process.platform === 'darwin' && !quitting) {
      event.preventDefault()
      win.hide()
    }
  })
  // A view's page lives until it's closed, so close them all with the window.
  win.on('closed', () => {
    for (const view of [page, failed, bar]) if (!view.webContents.isDestroyed()) view.webContents.close()
    if (mainWindow !== win) return
    mainWindow = mainPage = titleBar = errorPage = null
    errorView = null
    loadFailure = shownFailure = null
    loading = findOpen = false
    findQuery = ''
  })

  void bar.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(titleBarHtml(process.platform))}`)
  void failed.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorPageHtml())}`)
  // A failed load shows the error page (did-fail-load above), so the promise's rejection has nothing left to say.
  page.webContents.loadURL(HOME.toString()).catch(() => {})
  if (TEST_RUN) {
    // A view only paints in a window on screen, so a test run shows this one invisible and click-through.
    win.setOpacity(0.01)
    win.setIgnoreMouseEvents(true)
    win.showInactive()
  } else {
    if (state.maximized) win.maximize()
    win.show()
  }
  return win
}

/** Tell the title bar what to show: whether Back and Forward can go anywhere, and its colours. */
function updateTitleBar() {
  if (!mainWindow || !mainPage || !titleBar || titleBar.isDestroyed()) return
  const history = mainPage.navigationHistory
  const state: TitleBarState = {
    canGoBack: history.canGoBack(),
    canGoForward: history.canGoForward(),
    loading,
    background: toHex(barColor),
    dark: isDark(barColor),
    inset: barInset(process.platform, mainWindow.isFullScreen()),
    insetRight: barInsetRight(process.platform),
  }
  titleBar.send('title-bar:state', state)
}

/** Show the error page while the last load failed, with what went wrong; hide it once a load works. */
function updateErrorPage() {
  if (!errorView || !errorPage || errorPage.isDestroyed()) return
  const state: ErrorPageState | null = shownFailure
    ? { ...shownFailure.failure, loading, background: toHex(barColor), dark: isDark(barColor) }
    : null
  const wasShown = errorView.getVisible()
  errorView.setVisible(!!state)
  errorPage.send('error-page:state', state)
  // Enter means Try Again while it's up; the keyboard goes back to the page when it goes.
  if (wasShown !== !!state && mainWindow?.isFocused()) focusKeyboard()
}

function paintTitleBar(color: Rgb) {
  barColor = color
  if (mainWindow) {
    mainWindow.setBackgroundColor(toHex(color))
    if (process.platform !== 'darwin') mainWindow.setTitleBarOverlay(windowControls(color))
  }
  updateTitleBar()
  updateErrorPage()
}

/** History → Copy Link (there's no address bar to copy it from). */
function copyPageLink() {
  const page = focusedPage()
  const link = pageLink(page?.getURL(), ORIGINS)
  if (!link) return shell.beep()
  copyText(link, page, 'Link copied')
}

/** Edit → Find (⌘F / Ctrl+F): the Find box in the main window's title bar, with the keyboard in it. */
/** Whether the menu is acting on the main window: it is unless another of this app's windows (a pop-up) has the focus. */
function menuTargetsMainWindow(): boolean {
  const focused = BaseWindow.getFocusedWindow()
  return !!mainWindow && (!focused || focused === mainWindow)
}

function openFind() {
  if (!titleBar || !menuTargetsMainWindow()) return
  findOpen = true
  keyboardIn = 'bar'
  titleBar.focus()
  titleBar.send('title-bar:find-open')
}

/** Edit → Find Next / Previous (⌘G, ⇧⌘G): step through the last search, or open the Find box for a new one. */
function findAgain(forward: boolean) {
  if (!mainPage || !menuTargetsMainWindow()) return
  if (!findOpen || !findQuery) return openFind()
  mainPage.findInPage(findQuery, { findNext: false, forward })
}

/** A right-click on a page: what's under the pointer (context-menu.ts), done on that page. */
function showContextMenu(contents: WebContents, params: ContextMenuParams) {
  // The title bar and the error page are this app's own pages, with nothing to offer.
  if (contents === titleBar || contents === errorPage) return
  const history = contents.navigationHistory
  const page = { canGoBack: history.canGoBack(), canGoForward: history.canGoForward(), link: pageLink(contents.getURL(), ORIGINS) }
  const items = contextMenuItems(params, page, ORIGINS, { mac: process.platform === 'darwin', dev: !app.isPackaged })
  const template = items.map(
    (item): MenuItemConstructorOptions =>
      item === 'separator'
        ? { type: 'separator' }
        : {
            label: item.label,
            enabled: item.enabled ?? true,
            ...(item.accelerator ? { accelerator: item.accelerator, registerAccelerator: false } : {}),
            click: () => runContextAction(contents, params, item.action),
          },
  )
  const window = contents === mainPage ? mainWindow : BrowserWindow.fromWebContents(contents)
  Menu.buildFromTemplate(template).popup(window ? { window } : {})
}

function runContextAction(contents: WebContents, params: ContextMenuParams, action: ContextAction) {
  if (contents.isDestroyed()) return
  switch (action.do) {
    case 'replace-misspelling':
      contents.replaceMisspelling(action.word)
      break
    case 'learn-spelling':
      contents.session.addWordToSpellCheckerDictionary(action.word)
      break
    case 'open-in-browser':
      if (opensExternally(action.url)) void shell.openExternal(action.url)
      break
    case 'copy-text':
      copyText(action.text, contents, action.copied)
      break
    case 'copy-image':
      contents.copyImageAt(params.x, params.y)
      break
    case 'save-image':
      contents.downloadURL(action.url)
      break
    case 'edit':
      contents[action.command]()
      break
    case 'look-up':
      contents.showDefinitionForSelection()
      break
    case 'back':
    case 'forward':
      go(contents, action.do)
      break
    case 'reload':
      contents.reload()
      break
    case 'inspect':
      contents.inspectElement(params.x, params.y)
      break
  }
}

function showMainWindow() {
  if (!app.isReady()) return
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createMainWindow()
  // A test run's window stays invisible and never takes the keyboard (TEST_RUN, above).
  if (TEST_RUN) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** The page the menu acts on: a pop-up's own when one has the focus, else Busy Bee's in the main window. */
function focusedPage(): WebContents | undefined {
  const focused = BaseWindow.getFocusedWindow()
  if (!focused || focused === mainWindow) return mainPage ?? undefined
  return focused instanceof BrowserWindow ? focused.webContents : undefined
}

/** The navigation policy (navigation.ts), on every page Electron creates: the main window, pop-ups and their pop-ups. */
function guard(contents: WebContents) {
  const police = (event: { preventDefault(): void }, url: string) => {
    const destination = destinationOf(url, ORIGINS)
    if (destination === 'app') return
    if (destination === 'sign-in') {
      signingIn.add(contents)
      return
    }
    if (destination === 'browser' && signingIn.has(contents)) return
    event.preventDefault()
    if (destination === 'google') void continueWithGoogle(contents, url)
    if (destination === 'browser') void shell.openExternal(url)
  }

  contents.on('will-navigate', (event) => police(event, event.url))
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame) police(event, event.url)
  })
  contents.on('did-navigate', (_event, url) => {
    if (isAppUrl(url)) signingIn.delete(contents)
  })
  contents.on('did-create-window', (child, { url }) => {
    if (destinationOf(url, ORIGINS) === 'sign-in') signingIn.add(child.webContents)
  })
  contents.on('context-menu', (_event, params) => showContextMenu(contents, params))
  contents.setWindowOpenHandler(({ url }) => {
    const destination = destinationOf(url, ORIGINS)
    if (destination === 'app' || destination === 'sign-in') {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 800, autoHideMenuBar: true } }
    }
    if (destination === 'google') void continueWithGoogle(contents, url)
    if (destination === 'browser') void shell.openExternal(url)
    return { action: 'deny' }
  })
}

/**
 * Google refuses its sign-in pages inside desktop apps. Signing in to Busy Bee
 * goes through the browser and comes back (sign-in.ts); anything else on Google,
 * like connecting a Google account, continues in the browser.
 */
async function continueWithGoogle(contents: WebContents, url: string) {
  const signingIn = isGoogleSignIn(url, ORIGINS)
  if (!signingIn || !(await hasBrowserSignIn())) return explainGoogle(contents, signingIn)
  const request = newSignInRequest()
  pendingSignIns.set(request.state, request)
  const page = browserSignInUrl(HOME, request, 'google')
  console.log(`Signing in through the browser: ${page}`)
  await shell.openExternal(page)
}

/** A Busy Bee from before the browser sign-in page answers 404 there, so ask again until it has one. */
async function hasBrowserSignIn(): Promise<boolean> {
  if (browserSignIn) return true
  try {
    const response = await net.fetch(new URL('/desktop/sign-in', HOME).toString(), { method: 'HEAD', redirect: 'manual' })
    browserSignIn = response.status !== 404
    return browserSignIn
  } catch {
    return false
  }
}

/** busybee://auth?code=…&state=… from the browser: finish signing in, in the app's own window. */
function handleSignInCallback(raw: string) {
  const callback = parseSignInCallback(raw)
  if (!callback) return
  if (!mainWindow || mainWindow.isDestroyed() || !mainPage) {
    earlyCallbacks.push(raw)
    return
  }
  const request = takeSignInRequest(pendingSignIns, callback.state)
  showMainWindow()
  if (!request) {
    // Not a sign-in this app started, or too old to trust: never act on it.
    void dialog.showMessageBox(mainWindow, {
      type: 'warning',
      message: "That sign-in didn't come from this app, or it expired",
      detail: 'Start signing in again from Busy Bee.',
    })
    return
  }
  void mainPage.loadURL(finishSignInUrl(HOME, callback.code, request.verifier))
}

/** Windows and Linux pass a busybee:// link as an argument. */
const callbackIn = (argv: string[]) => argv.find((arg) => arg.startsWith(`${CALLBACK_SCHEME}://`))

/** Google steps the app can't bring back: they continue in the browser. */
async function explainGoogle(contents: WebContents, signingIn: boolean) {
  if (googleNoticeOpen) return
  googleNoticeOpen = true
  try {
    const options: MessageBoxOptions = {
      type: 'info',
      buttons: ['Continue in Browser', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: 'Google continues in your browser',
      detail: signingIn
        ? "Google doesn't allow its sign-in pages inside desktop apps, so this step happens in your browser. To sign in to Busy Bee here, use email or GitHub."
        : "Google doesn't allow its sign-in pages inside desktop apps, so this step happens in your browser.",
    }
    const parent = contents === mainPage ? mainWindow : BrowserWindow.fromWebContents(contents)
    const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
    if (response === 0) await shell.openExternal(currentAppPage(contents))
    // A pop-up that went straight to Google has nothing left to show.
    if (parent && parent !== mainWindow && !isAppUrl(contents.getURL())) parent.close()
  } finally {
    googleNoticeOpen = false
  }
}

/** A link that opened a window only to download a file leaves it blank: hide it, and close it when the download ends. */
function closeDownloadOnlyWindows() {
  session.defaultSession.on('will-download', (_event, item, contents) => {
    const win = BrowserWindow.fromWebContents(contents)
    const url = contents.getURL()
    if (!win || win === mainWindow || (url && url !== 'about:blank')) return
    win.hide()
    item.once('done', () => {
      if (!win.isDestroyed()) win.close()
    })
  })
}

function limitPermissions() {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(PERMISSIONS.has(permission) && isAppUrl(details.requestingUrl))
  })
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) => PERMISSIONS.has(permission) && ORIGINS.has(requestingOrigin))
}

const fromApp = (event: IpcMainEvent | IpcMainInvokeEvent) => isAppUrl(event.senderFrame?.url)

function handleBridge() {
  ipcMain.handle('busy-bee:notify', (event, input: unknown) => {
    const note = fromApp(event) ? parseNotification(input) : null
    if (!note || !Notification.isSupported()) return false
    const notification = new Notification({ title: note.title, body: note.body })
    liveNotifications.add(notification)
    notification.on('close', () => liveNotifications.delete(notification))
    notification.on('click', () => {
      liveNotifications.delete(notification)
      showMainWindow()
      const target = note.path ? new URL(note.path, HOME) : null
      if (target && target.origin === HOME.origin) void mainPage?.loadURL(target.toString())
    })
    notification.show()
    if (process.platform === 'win32' && mainWindow && !mainWindow.isFocused()) mainWindow.flashFrame(true)
    return true
  })
  ipcMain.handle('busy-bee:badge', (event, input: unknown) => {
    const count = fromApp(event) ? parseBadgeCount(input) : null
    return count === null ? false : app.setBadgeCount(count)
  })
  ipcMain.on('busy-bee:top-color', (event, input: unknown) => {
    const color = parseHexColor(input)
    if (color && event.sender === mainPage && fromApp(event)) paintTitleBar(color)
  })
}

/** The title bar's buttons and Find box (title-bar-preload.ts). Only the bar itself is listened to. */
function handleTitleBar() {
  const fromBar = (event: IpcMainEvent) => !!titleBar && event.sender === titleBar
  const step = (where: 'back' | 'forward') => (event: IpcMainEvent) => {
    if (!fromBar(event)) return
    go(mainPage, where)
    focusKeyboard()
  }
  ipcMain.on('title-bar:back', step('back'))
  ipcMain.on('title-bar:forward', step('forward'))
  ipcMain.on('title-bar:menu', (event, x: unknown, y: unknown) => {
    if (!fromBar(event) || !mainWindow || typeof x !== 'number' || typeof y !== 'number') return
    Menu.getApplicationMenu()?.popup({ window: mainWindow, x: Math.round(x), y: Math.round(y) })
  })
  ipcMain.on('title-bar:find', (event, text: unknown, options: unknown) => {
    if (!fromBar(event) || !mainPage) return
    findQuery = typeof text === 'string' ? text.slice(0, 500) : ''
    if (!findQuery) return mainPage.stopFindInPage('clearSelection')
    const { findNext, forward } = (options ?? {}) as { findNext?: unknown; forward?: unknown }
    mainPage.findInPage(findQuery, { findNext: findNext !== false, forward: forward !== false })
  })
  ipcMain.on('title-bar:find-close', (event) => {
    if (!fromBar(event)) return
    findOpen = false
    findQuery = ''
    keyboardIn = 'page'
    mainPage?.stopFindInPage('keepSelection')
    focusKeyboard()
  })
}

/** The error page's Try Again, and its own retries (error-page.ts). Only the error page itself is listened to. */
function handleErrorPage() {
  ipcMain.on('error-page:retry', (event) => {
    if (!errorPage || event.sender !== errorPage || !shownFailure || !mainPage || loading) return
    // Retry what failed if it may load in the window at all; anything else starts again from Home.
    const { url } = shownFailure
    const destination = destinationOf(url, ORIGINS)
    const target = destination === 'app' || destination === 'sign-in' ? url : HOME.toString()
    mainPage.loadURL(target).catch(() => {})
  })
}

/** The window's content in one picture: the title bar above the page. Null if the two don't line up. */
function stackImages(top: NativeImage, bottom: NativeImage): NativeImage | null {
  const scaleFactor = bottom.getScaleFactors()[0] ?? 1
  const [upper, lower] = [top.toBitmap({ scaleFactor }), bottom.toBitmap({ scaleFactor })]
  const width = Math.round(bottom.getSize().width * scaleFactor)
  const height = (upper.length + lower.length) / 4 / width
  if (!Number.isInteger(height) || upper.length % (4 * width) !== 0) return null
  return nativeImage.createFromBitmap(Buffer.concat([upper, lower]), { width, height, scaleFactor })
}

function runSmokeTest(page: WebContents, bar: WebContents, file: string) {
  const fail = (reason: string) => {
    console.error(`smoke: ${reason}`)
    app.exit(1)
  }
  const timer = setTimeout(() => fail('Busy Bee did not load within 60s'), 60_000)
  page.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    // -3 is a navigation this app cancelled on purpose (navigation.ts).
    if (isMainFrame && code !== -3) fail(`${description} (${code}) loading ${url}`)
  })
  page.once('did-finish-load', () => {
    // Give the page a moment to render past its loading state.
    setTimeout(async () => {
      clearTimeout(timer)
      const captured = await Promise.all([bar.capturePage(), page.capturePage()]).catch((error: Error) => fail(error.message))
      if (!captured) return
      const [barImage, pageImage] = captured
      const image = stackImages(barImage, pageImage) ?? pageImage
      fs.writeFileSync(file, image.toPNG())
      console.log(JSON.stringify({ url: page.getURL(), title: page.getTitle(), titleBar: toHex(barColor), screenshot: file, ...image.getSize() }))
      app.quit()
    }, 4000)
  })
}

/**
 * A Mac app opened straight from its DMG, or moved while it's open, crashes the
 * next time Chromium starts a helper process, because the helper's path is gone.
 * So offer, once, to move it into Applications; Electron moves it and relaunches it.
 */
async function offerMoveToApplications(): Promise<boolean> {
  if (process.platform !== 'darwin' || !app.isPackaged || TEST_RUN || app.isInApplicationsFolder()) return false
  const declined = path.join(app.getPath('userData'), 'declined-move-to-applications')
  if (fs.existsSync(declined)) return false
  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Move to Applications', 'Not Now'],
    defaultId: 0,
    cancelId: 1,
    message: 'Move Busy Bee to your Applications folder?',
    detail: "It's running from outside Applications. If this copy is moved, or its disk image ejected, while it's open, it will quit.",
  })
  if (response !== 0) {
    fs.writeFileSync(declined, '')
    return false
  }
  try {
    return app.moveToApplicationsFolder()
  } catch {
    dialog.showErrorBox("Busy Bee couldn't move itself", 'Drag it into Applications, then open it from there.')
    return false
  }
}

if (!TEST_RUN && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // Windows shows notifications only for an app with an ID; this one matches the installer's (appId in electron-builder.yml).
  if (process.platform === 'win32') app.setAppUserModelId('ai.busy-bee.desktop')
  // The installers register busybee:// too; this also makes this copy its default handler.
  if (app.isPackaged && !TEST_RUN) app.setAsDefaultProtocolClient(CALLBACK_SCHEME)
  app.on('web-contents-created', (_event, contents) => guard(contents))
  app.on('second-instance', (_event, argv) => {
    showMainWindow()
    const callback = callbackIn(argv)
    if (callback) handleSignInCallback(callback)
  })
  // Mac delivers busybee:// links here, including one that launches the app.
  app.on('open-url', (event, url) => {
    event.preventDefault()
    handleSignInCallback(url)
  })
  app.on('activate', showMainWindow)
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  void app.whenReady().then(async () => {
    // When the move works, Electron quits and relaunches from Applications.
    if (await offerMoveToApplications()) return
    limitPermissions()
    closeDownloadOnlyWindows()
    handleBridge()
    handleTitleBar()
    handleErrorPage()
    buildMenu({
      page: focusedPage,
      home: () => {
        showMainWindow()
        mainPage?.loadURL(HOME.toString()).catch(() => {})
      },
      copyLink: copyPageLink,
      openInBrowser: () => void shell.openExternal(currentAppPage(focusedPage())),
      find: openFind,
      findAgain,
    })
    mainWindow = createMainWindow()
    if (SMOKE_FILE && mainPage && titleBar) runSmokeTest(mainPage, titleBar, path.resolve(SMOKE_FILE))
    for (const raw of [...earlyCallbacks.splice(0), callbackIn(process.argv)]) if (raw) handleSignInCallback(raw)
  })
}
