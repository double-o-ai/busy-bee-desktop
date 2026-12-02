import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ContextEntry, ContextItem, contextMenuItems, ContextParams, PageState } from './context-menu'
import { appOrigins, appUrl } from './navigation'

const prod = appOrigins(appUrl({}))
const mac = { mac: true, dev: false }
const windows = { mac: false, dev: false }
const page: PageState = { canGoBack: true, canGoForward: false, link: 'https://busy-bee.ai/v3/projects' }

const nothing: ContextParams = {
  linkURL: '',
  srcURL: '',
  mediaType: 'none',
  hasImageContents: false,
  isEditable: false,
  selectionText: '',
  misspelledWord: '',
  dictionarySuggestions: [],
  editFlags: { canUndo: false, canRedo: false, canCut: false, canCopy: false, canPaste: true, canSelectAll: true },
}
const at = (params: Partial<ContextParams>) => ({ ...nothing, ...params })
const labels = (items: ContextItem[]) => items.map((item) => (item === 'separator' ? '—' : item.label))
const entry = (items: ContextItem[], label: string) =>
  items.find((item): item is ContextEntry => item !== 'separator' && item.label === label)

test("an empty spot offers what a browser's toolbar would: Back, Forward, Reload, and the page's link", () => {
  const items = contextMenuItems(nothing, page, prod, mac)
  assert.deepEqual(labels(items), ['Back', 'Forward', 'Reload', '—', 'Copy Page Link', 'Open Page in Browser'])
  assert.equal(entry(items, 'Back')?.enabled, true)
  assert.equal(entry(items, 'Forward')?.enabled, false)
  assert.deepEqual(entry(items, 'Copy Page Link')?.action, { do: 'copy-text', text: page.link, copied: 'Link copied' })
})

test('a page with no link to share (the sign-in hand-off) offers none', () => {
  const items = contextMenuItems(nothing, { ...page, link: null }, prod, mac)
  assert.equal(entry(items, 'Copy Page Link')?.enabled, false)
  assert.equal(entry(items, 'Open Page in Browser')?.enabled, false)
})

test('links to Busy Bee or anywhere else can be opened in the browser or copied', () => {
  for (const link of ['https://busy-bee.ai/tasks/1', 'https://github.com/double-o-ai']) {
    const items = contextMenuItems(at({ linkURL: link }), page, prod, mac)
    assert.deepEqual(labels(items), ['Open Link in Browser', 'Copy Link'], link)
    assert.deepEqual(entry(items, 'Open Link in Browser')?.action, { do: 'open-in-browser', url: link })
    assert.deepEqual(entry(items, 'Copy Link')?.action, { do: 'copy-text', text: link, copied: 'Link copied' })
  }
})

test('an email link copies the address, without mailto: or a subject', () => {
  const items = contextMenuItems(at({ linkURL: 'mailto:security%40example.com?subject=Hi' }), page, prod, mac)
  assert.deepEqual(labels(items), ['Send Email', 'Copy Email Address'])
  assert.deepEqual(entry(items, 'Copy Email Address')?.action, { do: 'copy-text', text: 'security@example.com', copied: 'Email address copied' })
})

test('file: and javascript: links offer nothing to open or copy', () => {
  for (const link of ['javascript:alert(1)', 'file:///etc/passwd']) {
    assert.deepEqual(labels(contextMenuItems(at({ linkURL: link }), page, prod, mac)), labels(contextMenuItems(nothing, page, prod, mac)), link)
  }
})

test('a text field gets spelling fixes first, then the edit commands, each enabled only when it can act', () => {
  const field = at({
    isEditable: true,
    misspelledWord: 'teh',
    dictionarySuggestions: ['the', 'ten', 'tea', 'tech', 'TeX', 'tee'],
    editFlags: { canUndo: true, canRedo: false, canCut: false, canCopy: false, canPaste: true, canSelectAll: true },
  })
  const items = contextMenuItems(field, page, prod, mac)
  assert.deepEqual(labels(items), [
    'the', 'ten', 'tea', 'tech', 'TeX', 'Add to Dictionary', '—',
    'Undo', 'Redo', '—',
    'Cut', 'Copy', 'Paste', 'Paste and Match Style', 'Select All',
  ])
  assert.deepEqual(entry(items, 'the')?.action, { do: 'replace-misspelling', word: 'the' })
  assert.deepEqual(entry(items, 'Add to Dictionary')?.action, { do: 'learn-spelling', word: 'teh' })
  assert.equal(entry(items, 'Undo')?.enabled, true)
  assert.equal(entry(items, 'Cut')?.enabled, false)
  assert.equal(entry(items, 'Paste')?.enabled, true)
})

test('a misspelling with no suggestions says so', () => {
  const items = contextMenuItems(at({ isEditable: true, misspelledWord: 'qwzx' }), page, prod, mac)
  assert.equal(entry(items, 'No Guesses Found')?.enabled, false)
})

test('selected text can be copied, and looked up on a Mac', () => {
  const selected = at({ selectionText: '  Quarterly   planning review for the whole team  ' })
  assert.deepEqual(labels(contextMenuItems(selected, page, prod, mac)), ['Copy', 'Look Up “Quarterly planning revi…”'])
  assert.deepEqual(labels(contextMenuItems(selected, page, prod, windows)), ['Copy'])
})

test('images can be copied, and saved; only web addresses are offered for copying', () => {
  const image = at({ mediaType: 'image', srcURL: 'https://busy-bee.ai/logo.png', hasImageContents: true })
  assert.deepEqual(labels(contextMenuItems(image, page, prod, mac)), ['Copy Image', 'Copy Image Address', 'Save Image As…'])
  const inline = at({ mediaType: 'image', srcURL: 'data:image/png;base64,AAAA', hasImageContents: true })
  assert.deepEqual(labels(contextMenuItems(inline, page, prod, mac)), ['Copy Image', 'Save Image As…'])
})

test('a linked image gets the link and the image items', () => {
  const linked = at({ linkURL: 'https://busy-bee.ai/tasks/1', mediaType: 'image', srcURL: 'https://busy-bee.ai/a.png', hasImageContents: true })
  assert.deepEqual(labels(contextMenuItems(linked, page, prod, mac)), [
    'Open Link in Browser', 'Copy Link', '—', 'Copy Image', 'Copy Image Address', 'Save Image As…',
  ])
})

test('Windows menus show shortcuts, Mac ones do not, and only a development build offers Inspect Element', () => {
  const win = contextMenuItems(nothing, page, prod, windows)
  assert.equal(entry(win, 'Back')?.accelerator, 'Alt+Left')
  assert.equal(entry(contextMenuItems(nothing, page, prod, mac), 'Back')?.accelerator, undefined)
  assert.equal(entry(win, 'Inspect Element'), undefined)
  const dev = contextMenuItems(nothing, page, prod, { mac: true, dev: true })
  assert.deepEqual(labels(dev).slice(-2), ['—', 'Inspect Element'])
})

test('separators only ever sit between groups', () => {
  const cases = [nothing, at({ linkURL: 'javascript:void 0' }), at({ isEditable: true }), at({ selectionText: 'x', linkURL: 'https://a.example' })]
  for (const params of cases) {
    const items = labels(contextMenuItems(params, page, prod, { mac: true, dev: true }))
    assert.notEqual(items[0], '—')
    assert.notEqual(items.at(-1), '—')
    assert.ok(!items.some((item, index) => item === '—' && items[index + 1] === '—'), items.join(', '))
  }
})
