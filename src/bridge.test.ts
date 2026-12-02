import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAppPath, parseBadgeCount, parseNotification } from './bridge'

test('notification links stay inside Busy Bee', () => {
  assert.ok(isAppPath('/tasks/123?tab=review'))
  for (const path of ['//evil.example', 'https://evil.example', '/\\evil.example', 'tasks/1', '', 42, null]) {
    assert.equal(isAppPath(path), false, String(path))
  }
})

test('a notification needs a title; long text is cut; a bad path rejects it', () => {
  assert.equal(parseNotification({ body: 'no title' }), null)
  assert.equal(parseNotification({ title: '   ' }), null)
  assert.equal(parseNotification({ title: 'Review', path: 'https://evil.example' }), null)
  assert.deepEqual(parseNotification({ title: 'Review ready', body: 'Write Content', path: '/tasks/1' }), {
    title: 'Review ready',
    body: 'Write Content',
    path: '/tasks/1',
  })
  assert.equal(parseNotification({ title: 'x'.repeat(500) })?.title.length, 120)
})

test('badge counts are whole numbers from 0, capped', () => {
  for (const bad of [-1, 1.5, '3', NaN, null]) assert.equal(parseBadgeCount(bad), null, String(bad))
  assert.equal(parseBadgeCount(0), 0)
  assert.equal(parseBadgeCount(5), 5)
  assert.equal(parseBadgeCount(1_000_000), 9999)
})
