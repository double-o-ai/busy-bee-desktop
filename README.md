# Busy Bee desktop

Busy Bee for Mac and Windows: a native window around the hosted app
(https://busy-bee.ai). The app *is* the website, so every web deploy reaches
desktop users with no desktop release. This repo only adds what a browser tab
can't: its own dock/taskbar app, native notifications, a dock badge, and links
that behave like an app's.

## Run it

```sh
npm install
npm start                                     # against https://busy-bee.ai
BUSY_BEE_URL=http://localhost:3100 npm start  # against a local dev server
npm test                                      # the pure parts: link policy, menus, title bar, error page, sign-in
npm run smoke                                 # load, screenshot to smoke.png, quit
npm run e2e                                   # drive the real app end to end, invisibly (e2e/drive.mjs)
node e2e/drive.mjs "release/mac-universal/Busy Bee.app/Contents/MacOS/Busy Bee"   # the same, on a packaged build
node e2e/drive.mjs "release/win-unpacked/Busy Bee.exe"                            # …on Windows
```

`npm run e2e` serves a stand-in Busy Bee (`e2e/server.mjs`), takes it down
and brings it back, and checks Back/Forward, the loading line, Find, Copy
Link, every right-click menu and the error page, through the DevTools
protocol. Its window is invisible and never takes the keyboard, and the real
clipboard and native menus are never touched, so it's safe to run while
you're working. Screenshots land in `$TMPDIR/busy-bee-e2e`. CI runs it on
every push against the packaged app, on a Mac and on a Windows PC, and keeps
the screenshots (the `e2e-macOS` and `e2e-Windows` artifacts).

## Build installers

```sh
npm run dist:mac   # release/Busy-Bee-mac.dmg: one DMG for Apple silicon and Intel Macs
npm run dist:win   # release/Busy-Bee-windows.exe: one installer for x64 and ARM PCs (build on Windows, or in CI)
```

CI (`.github/workflows/build.yml`) builds both on every push, runs the
end-to-end checks on each, and keeps the installers and the checks'
screenshots as workflow artifacts. A version tag also publishes the installers
as a GitHub Release (Releasing, below).

These are direct downloads, not app-store apps. Until they're signed
(Releasing, below), people install them like this:

- **Mac**: open the DMG and drag Busy Bee to Applications. The first time it
  opens, macOS says it can't verify the developer. Click Done, then go to
  System Settings → Privacy & Security, click **Open Anyway** next to Busy Bee,
  and enter your password.
- **Windows**: the browser may warn that the file isn't commonly downloaded:
  choose Keep. Run the installer, and at "Windows protected your PC", click
  **More info**, then **Run anyway**.

## How it behaves

| A link or redirect to… | Goes to |
|---|---|
| busy-bee.ai or app.busy-bee.ai | the window |
| another site that will send you back (an OAuth request whose `redirect_uri` is Busy Bee: GitHub sign-in, connector set-up) | the window, until it lands back on Busy Bee |
| Google sign-in to Busy Bee | your browser: it signs in there and hands the app a one-time code on `busybee://auth` (src/sign-in.ts; a server without `/desktop/sign-in` gets a prompt instead) |
| other Google pages (connecting a Google account) | the browser, after a prompt: Google blocks its sign-in inside desktop apps |
| any other site, or `mailto:` | the system browser |
| `file:`, `javascript:`, other schemes | nowhere |

### Getting around

There's no browser around the window, so the app stands in for the parts of
one that people reach for:

| A browser's… | In Busy Bee |
|---|---|
| ← and → | ← and → in the title bar, beside the window buttons. Also ⌘[ ⌘] (Alt+← Alt+→ on Windows), History → Back / Forward, right-click → Back / Forward, a mouse's side buttons, and a three-finger swipe on a Mac trackpad set to "Swipe between pages: two or three fingers" |
| tab spinner | a thin amber line along the bottom of the title bar while a page loads |
| address bar | History → Copy Link (⇧⌘C / Ctrl+Shift+C), and History → Open in Browser. The title bar says "Link copied". The desktop sign-in hand-off never has a link to copy: its address carries a one-time code |
| right-click menu | a menu for what's under the pointer: Back, Forward, Reload and the page's link on an empty spot; Open Link in Browser and Copy Link on a link; Send Email and Copy Email Address on an email link; Undo, Cut, Copy, Paste and spelling fixes in a text field; Copy Image and Save Image As… on an image; Copy and Look Up on selected text |
| Find (⌘F) | the same shortcut opens a Find box at the right end of the title bar: Enter or ⌘G for the next match, Shift+Enter or ⇧⌘G for the previous, Esc to close |
| error page | "You're offline" or "Can't reach Busy Bee" over the page, with Try Again. It also tries again every 15 seconds, and as soon as the Mac is back online |
| Home and Reload | History → Home (⇧⌘H); View → Reload (⌘R) and right-click → Reload |

The title bar takes the colour of the top of the page, so it blends into any
theme. On Windows it also has a ☰ button for the app menu, since there's no
menu bar, and Windows draws minimise, maximise and close at its right end.

Pages get notifications, the microphone (dictation), clipboard and full
screen, and only Busy Bee pages do. On Mac, closing the window hides it, so
the app keeps running and can still notify; ⌘Q quits.

## What Busy Bee pages see: `window.busyBeeDesktop`

```ts
window.busyBeeDesktop?.version           // "0.1.0"
window.busyBeeDesktop?.platform          // "darwin" | "win32"
await window.busyBeeDesktop?.notify({ title, body, path: '/tasks/123' })  // click → opens path
await window.busyBeeDesktop?.setBadgeCount(3)                            // Mac dock badge; false on Windows
```

The web app feature-detects it. Only ever add to it; old desktop versions
stay installed for a while.

## Layout

```
src/main.ts          window (title bar + page + error page), navigation policy, permissions, notifications, menus' actions
src/title-bar.ts     the title bar: Back, Forward, the loading line, Find, its colour (pure; title-bar.test.ts)
src/title-bar-preload.ts  what the title bar can do
src/context-menu.ts  what a right-click offers (pure; context-menu.test.ts)
src/error-page.ts    what a failed load says, and the page that says it (pure; error-page.test.ts)
src/error-page-preload.ts  what the error page can do: Try Again
src/navigation.ts    where a URL may go, and which pages have a link to share (pure; navigation.test.ts)
src/bridge.ts        checks on what pages send (pure; bridge.test.ts)
src/sign-in.ts       Google sign-in through the browser: PKCE request, busybee:// callback (pure; sign-in.test.ts)
src/preload.ts       window.busyBeeDesktop, and the page's top colour for the title bar
src/menu.ts          app menu (Edit is what makes ⌘C/⌘V work on Mac; History and Find stand in for the browser)
src/window-state.ts  remembers size and position
e2e/                 the end-to-end run (drive.mjs) and its stand-in Busy Bee (server.mjs)
build/               icon and Mac entitlements
electron-builder.yml installers: Mac dmg + zip (arm64, x64), Windows NSIS (x64, arm64)
```

A page script must never declare a name its preload exposes (`const errorPage`
next to `window.errorPage`): that's a SyntaxError, and the whole script stops.
`error-page.test.ts` checks for it.

## Updates

The app carries its own Chromium, so its security fixes reach people only
through new Electron versions. Dependabot (`.github/dependabot.yml`) looks for
new Electron and build-tool versions every day, and new CI actions every week,
and opens a pull request for each. CI builds it and runs the unit tests and
the end-to-end checks on a Mac and on Windows; if everything passes, it merges
itself. A major version (a new Electron major, say) waits for a person.
Reaching installed apps also needs releases and auto-update (below).

## Releasing

```sh
npm version 0.2.1               # sets the version, commits it, and tags it v0.2.1
git push origin main v0.2.1
```

The tag makes CI build both installers and run every check on a Mac and on
Windows, and only if all of it passes, publish a GitHub Release with the DMG
and the Windows installer attached. The installers have the same names in
every release, so these links always download the newest, and the website's
download page uses them:

- https://github.com/double-o-ai/busy-bee-desktop/releases/latest/download/Busy-Bee-mac.dmg
- https://github.com/double-o-ai/busy-bee-desktop/releases/latest/download/Busy-Bee-windows.exe

A tag that doesn't match `package.json`'s version stops CI before it builds
anything.

### Signing (not set up yet)

Signing doesn't involve the App Store or the Microsoft Store; it only removes
the warnings above.

- **Mac**: an Apple Developer Program membership gives a Developer ID
  Application certificate (`CSC_LINK`, `CSC_KEY_PASSWORD`) and an App Store
  Connect API key for notarization, an automated malware scan with no review
  (`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`). Then, in
  `electron-builder.yml`, delete `identity: "-"` and set `hardenedRuntime` and
  `notarize` to true. Until then the app is ad-hoc signed: without that, a
  downloaded copy says it is "damaged" instead of offering Open Anyway.
- **Windows**: a code-signing certificate, or Microsoft's Trusted Signing
  service.
- **Auto-update**: electron-updater, once builds are signed (Mac only updates
  signed apps). It needs a `zip` Mac target next to the DMG, and
  electron-builder's update files (`latest-mac.yml`, `latest.yml`) attached to
  each Release.

## Next

1. **Try Google sign-in against busy-bee.ai.** It has only run against a local
   server so far.
2. **Notifications.** Web push doesn't work in Electron, so Busy Bee's pages
   should call `busyBeeDesktop.notify` for the alerts they'd otherwise push,
   and hide the push toggle on desktop. No page calls it yet.
3. **Page titles.** Every Busy Bee page is titled "Busy Bee", so the Window
   menu and the Dock can't tell windows apart, and a history list on ← (a
   browser's right-click or long press) would be a column of identical names.
   Per-page `<title>`s in the web app fix all three; the history list is then
   a small addition here.
4. **Signing, notarization and auto-update** (above).
5. **Windows**: try it by hand. CI runs the end-to-end checks on a Windows PC
   (x64) on every push, but nobody has used it there yet: the installer, the
   window buttons over the title bar with the ☰ menu and the Find box beside
   them, Google sign-in, notifications, and the ARM build.
6. **Windows tray**, so closing the window keeps notifications coming.

## Licence

Copyright © 2026 Double O, all rights reserved (LICENSE). The icons are
Lucide's, under the ISC licence; LICENSE carries its notice, and ships inside
the app.
