import { Menu, MenuItemConstructorOptions, WebContents } from 'electron'

type MenuActions = {
  /** The page in the focused window. The main window's page is a view inside it, which the built-in roles can't reach. */
  page: () => WebContents | undefined
  home: () => void
  /** Copy the focused page's link: there's no address bar to copy it from. */
  copyLink: () => void
  openInBrowser: () => void
  /** Show the Find box in the title bar. */
  find: () => void
  /** Step through the last search, or open the Find box if there isn't one. */
  findAgain: (forward: boolean) => void
}

/**
 * Standard menus (a Mac app needs Edit for copy and paste to work) plus what a
 * browser's toolbar and address bar would give: History (Back, Forward, Home,
 * the page's link) and Find.
 */
export function buildMenu(actions: MenuActions) {
  const isMac = process.platform === 'darwin'
  const onPage = (act: (page: WebContents) => void) => () => {
    const page = actions.page()
    if (page) act(page)
  }
  const zoomBy = (step: number) => onPage((page) => page.setZoomLevel(page.getZoomLevel() + step))
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    { role: 'fileMenu' },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac ? [{ role: 'pasteAndMatchStyle' } as MenuItemConstructorOptions] : []),
        { role: 'delete' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: actions.find },
        { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: () => actions.findAgain(true) },
        { label: 'Find Previous', accelerator: 'Shift+CmdOrCtrl+G', click: () => actions.findAgain(false) },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: onPage((page) => page.reload()) },
        { label: 'Force Reload', accelerator: 'Shift+CmdOrCtrl+R', click: onPage((page) => page.reloadIgnoringCache()) },
        { label: 'Toggle Developer Tools', accelerator: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', click: onPage((page) => page.toggleDevTools()) },
        { type: 'separator' },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: onPage((page) => page.setZoomLevel(0)) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: zoomBy(0.5) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: zoomBy(-0.5) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'History',
      submenu: [
        {
          label: 'Back',
          accelerator: isMac ? 'Cmd+[' : 'Alt+Left',
          click: onPage(({ navigationHistory: history }) => history.canGoBack() && history.goBack()),
        },
        {
          label: 'Forward',
          accelerator: isMac ? 'Cmd+]' : 'Alt+Right',
          click: onPage(({ navigationHistory: history }) => history.canGoForward() && history.goForward()),
        },
        { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', click: actions.home },
        { type: 'separator' },
        { label: 'Copy Link', accelerator: 'CmdOrCtrl+Shift+C', click: actions.copyLink },
        { label: 'Open in Browser', click: actions.openInBrowser },
      ],
    },
    { role: 'windowMenu' },
    // Mac: the Help menu's search box finds any menu item.
    ...(isMac ? [{ role: 'help', submenu: [] } as MenuItemConstructorOptions] : []),
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
