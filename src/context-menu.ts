/**
 * What a right-click offers. Electron shows no menu of its own, so without
 * this a right-click does nothing: no Copy or Paste, no Copy Link, no Back.
 * Pure, so it's tested without Electron (context-menu.test.ts); main.ts shows
 * it and does what's picked, on the page that was clicked.
 */
import { destinationOf } from './navigation'

/** The parts of Electron's ContextMenuParams this reads. */
export type ContextParams = {
  linkURL: string
  srcURL: string
  mediaType: string
  hasImageContents: boolean
  isEditable: boolean
  selectionText: string
  misspelledWord: string
  dictionarySuggestions: string[]
  editFlags: { canUndo: boolean; canRedo: boolean; canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
}

/** The page that was clicked. */
export type PageState = {
  canGoBack: boolean
  canGoForward: boolean
  /** Its link (navigation.ts pageLink), or null when it has none to share. */
  link: string | null
}

export type EditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'selectAll'

export type ContextAction =
  | { do: 'replace-misspelling'; word: string }
  | { do: 'learn-spelling'; word: string }
  | { do: 'open-in-browser'; url: string }
  /** `copied` is what the title bar says afterwards. */
  | { do: 'copy-text'; text: string; copied: string }
  | { do: 'copy-image' }
  | { do: 'save-image'; url: string }
  | { do: 'edit'; command: EditCommand }
  | { do: 'look-up' }
  | { do: 'back' }
  | { do: 'forward' }
  | { do: 'reload' }
  | { do: 'inspect' }
  | { do: 'nothing' }

export type ContextEntry = { label: string; action: ContextAction; enabled?: boolean; accelerator?: string }
export type ContextItem = ContextEntry | 'separator'

type Options = { mac: boolean; dev: boolean }

/** A selection, short enough for a menu label. */
function quote(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return `“${flat.length > 24 ? `${flat.slice(0, 23)}…` : flat}”`
}

function linkItems(link: string, origins: Set<string>): ContextEntry[] {
  if (link.toLowerCase().startsWith('mailto:')) {
    const address = decodeURIComponent(link.slice('mailto:'.length).split('?')[0])
    return [
      { label: 'Send Email', action: { do: 'open-in-browser', url: link } },
      { label: 'Copy Email Address', action: { do: 'copy-text', text: address, copied: 'Email address copied' } },
    ]
  }
  // file:, javascript: and other schemes go nowhere (navigation.ts), so they get nothing to open or copy.
  if (destinationOf(link, origins) === 'blocked') return []
  return [
    { label: 'Open Link in Browser', action: { do: 'open-in-browser', url: link } },
    { label: 'Copy Link', action: { do: 'copy-text', text: link, copied: 'Link copied' } },
  ]
}

function imageItems(params: ContextParams): ContextEntry[] {
  if (params.mediaType !== 'image' || !params.srcURL) return []
  const items: ContextEntry[] = []
  if (params.hasImageContents) items.push({ label: 'Copy Image', action: { do: 'copy-image' } })
  if (/^https?:/i.test(params.srcURL)) {
    items.push({ label: 'Copy Image Address', action: { do: 'copy-text', text: params.srcURL, copied: 'Image address copied' } })
  }
  if (/^(https?|data|blob):/i.test(params.srcURL)) items.push({ label: 'Save Image As…', action: { do: 'save-image', url: params.srcURL } })
  return items
}

export function contextMenuItems(params: ContextParams, page: PageState, origins: Set<string>, { mac, dev }: Options): ContextItem[] {
  // Mac context menus don't show shortcuts; Windows ones do.
  const keys = (accelerator: string) => (mac ? {} : { accelerator })
  const edit = (label: string, command: EditCommand, enabled: boolean, accelerator: string): ContextEntry => ({
    label,
    action: { do: 'edit', command },
    enabled,
    ...keys(accelerator),
  })
  const groups: ContextEntry[][] = []

  if (params.isEditable && params.misspelledWord) {
    const suggestions = params.dictionarySuggestions.slice(0, 5)
    groups.push([
      ...(suggestions.length
        ? suggestions.map((word): ContextEntry => ({ label: word, action: { do: 'replace-misspelling', word } }))
        : [{ label: 'No Guesses Found', action: { do: 'nothing' }, enabled: false } satisfies ContextEntry]),
      { label: 'Add to Dictionary', action: { do: 'learn-spelling', word: params.misspelledWord } },
    ])
  }
  if (params.linkURL) groups.push(linkItems(params.linkURL, origins))
  groups.push(imageItems(params))

  if (params.isEditable) {
    const can = params.editFlags
    groups.push([edit('Undo', 'undo', can.canUndo, 'Ctrl+Z'), edit('Redo', 'redo', can.canRedo, 'Ctrl+Y')])
    groups.push([
      edit('Cut', 'cut', can.canCut, 'Ctrl+X'),
      edit('Copy', 'copy', can.canCopy, 'Ctrl+C'),
      edit('Paste', 'paste', can.canPaste, 'Ctrl+V'),
      ...(mac ? [edit('Paste and Match Style', 'pasteAndMatchStyle', can.canPaste, '')] : []),
      edit('Select All', 'selectAll', can.canSelectAll, 'Ctrl+A'),
    ])
  } else if (params.selectionText.trim()) {
    groups.push([
      edit('Copy', 'copy', true, 'Ctrl+C'),
      ...(mac ? [{ label: `Look Up ${quote(params.selectionText)}`, action: { do: 'look-up' } } satisfies ContextEntry] : []),
    ])
  }

  // Nothing under the pointer: what a browser's toolbar and address bar would have offered.
  if (!groups.some((group) => group.length)) {
    groups.push([
      { label: 'Back', action: { do: 'back' }, enabled: page.canGoBack, ...keys('Alt+Left') },
      { label: 'Forward', action: { do: 'forward' }, enabled: page.canGoForward, ...keys('Alt+Right') },
      { label: 'Reload', action: { do: 'reload' }, ...keys('Ctrl+R') },
    ])
    groups.push([
      { label: 'Copy Page Link', action: { do: 'copy-text', text: page.link ?? '', copied: 'Link copied' }, enabled: !!page.link, ...keys('Ctrl+Shift+C') },
      { label: 'Open Page in Browser', action: { do: 'open-in-browser', url: page.link ?? '' }, enabled: !!page.link },
    ])
  }
  if (dev) groups.push([{ label: 'Inspect Element', action: { do: 'inspect' } }])

  return groups
    .filter((group) => group.length)
    .flatMap((group, index): ContextItem[] => (index ? ['separator', ...group] : group))
}
