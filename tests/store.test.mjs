import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_FOLDER, emptyStore, kindOfTarget, normalisePage, normaliseStore, moveBeforeInGroup,
  movePageToFolder, reorderFolder, reorderWithinGroup, addFolder, removeFolder, ensureFolder,
} from '../store.js'

const page = (id, group = 'G', extra = {}) => ({ id, group, title: id, target: `/tmp/${id}.html`, kind: 'html', ...extra })

test('kindOfTarget classifies urls, same-origin paths and files', () => {
  assert.equal(kindOfTarget('https://example.com/x'), 'url')
  assert.equal(kindOfTarget('http://127.0.0.1:8765/'), 'url')
  assert.equal(kindOfTarget('/custom-pages/local/8765/'), 'url')
  assert.equal(kindOfTarget('//evil.example/x'), undefined)
  assert.equal(kindOfTarget('/tmp/a.html'), 'html')
  assert.equal(kindOfTarget('/tmp/a.htm'), 'html')
  assert.equal(kindOfTarget('/tmp/a.md'), 'markdown')
  assert.equal(kindOfTarget('/tmp/a.markdown'), 'markdown')
  assert.equal(kindOfTarget('/tmp/a.txt'), undefined)
})

test('normalisePage fills defaults and rejects unusable records', () => {
  assert.equal(normalisePage(null), undefined)
  assert.equal(normalisePage({ target: '' }), undefined)
  assert.equal(normalisePage({ target: '/tmp/a.txt' }), undefined)

  const page = normalisePage({ target: '/tmp/report.html', group: '', note: 'hi', icon: '📊' })
  assert.equal(page.kind, 'html')
  assert.equal(page.title, 'report.html')
  assert.equal(page.group, '未分组')
  assert.equal(page.note, 'hi')
  assert.equal(page.icon, '📊')
  assert.ok(page.id.length > 0)
})

test('normalisePage keeps a stored kind and cap the icon length', () => {
  const page = normalisePage({ target: '/tmp/a.html', kind: 'url', icon: 'x'.repeat(40) })
  assert.equal(page.kind, 'url')
  assert.equal(page.icon.length, 16)
})

test('normaliseStore tolerates garbage and keeps the shelf icon', () => {
  assert.deepEqual(normaliseStore(null), emptyStore())
  assert.deepEqual(normaliseStore({ pages: 'nope' }).pages, [])

  const store = normaliseStore({ icon: '🚀', pages: [{ target: '/tmp/a.html' }, null, { target: '' }] })
  assert.equal(store.icon, '🚀')
  assert.equal(store.pages.length, 1)
  assert.equal(store.version, 2)
  assert.deepEqual(store.folders.map(folder => folder.name), [DEFAULT_FOLDER])
})

test('reorderWithinGroup swaps only inside the group', () => {
  const pages = [page('a'), page('b'), page('c', 'H')]
  const down = reorderWithinGroup(pages, 'a', 'down')
  assert.equal(down.ok, true)
  assert.deepEqual(down.pages.map(p => p.id), ['b', 'a', 'c'])

  const up = reorderWithinGroup(pages, 'c', 'up')
  assert.equal(up.moved, false)
  assert.deepEqual(up.pages.map(p => p.id), ['a', 'b', 'c'])
})

test('reorderWithinGroup reports unknown pages and bad directions', () => {
  const pages = [page('a')]
  assert.deepEqual(reorderWithinGroup(pages, 'nope', 'up'), { ok: false, reason: '页面不存在' })
  assert.deepEqual(reorderWithinGroup(pages, 'a', 'sideways'), { ok: false, reason: 'direction 只能是 up 或 down' })
})

test('moveBeforeInGroup moves a page in front of another', () => {
  const pages = [page('a'), page('b'), page('c')]
  const result = moveBeforeInGroup(pages, 'c', 'a')
  assert.equal(result.ok, true)
  assert.deepEqual(result.pages.map(p => p.id), ['c', 'a', 'b'])

  const same = moveBeforeInGroup(pages, 'a', 'a')
  assert.equal(same.moved, false)
})

test('moveBeforeInGroup refuses cross-group drops', () => {
  const pages = [page('a'), page('b', 'H')]
  const result = moveBeforeInGroup(pages, 'a', 'b')
  assert.equal(result.ok, false)
  assert.equal(result.reason, '不能跨分组拖动')
})

test('moveBeforeInGroup leaves the input array untouched', () => {
  const pages = [page('a'), page('b')]
  moveBeforeInGroup(pages, 'a', 'b')
  assert.deepEqual(pages.map(p => p.id), ['a', 'b'])
})


test('normaliseStore migrates v1 groups into folders', () => {
  const store = normaliseStore({
    version: 1,
    pages: [
      { target: '/tmp/a.html', group: 'Work' },
      { target: '/tmp/b.html', group: 'Home' },
      { target: '/tmp/c.html', group: 'Work' },
    ],
  })
  assert.deepEqual(store.folders.map(folder => folder.name), ['Work', 'Home'])
  assert.deepEqual(store.pages.map(page => page.group), ['Work', 'Home', 'Work'])
})

test('addFolder rejects blank and duplicate names', () => {
  const folders = [{ name: 'Work', icon: '' }]
  assert.equal(addFolder(folders, '  ').ok, false)
  assert.equal(addFolder(folders, 'Work').ok, false)
  assert.deepEqual(addFolder(folders, ' Home ').folders.map(folder => folder.name), ['Work', 'Home'])
})

test('removeFolder moves its pages to the default folder', () => {
  const folders = [{ name: 'Work', icon: '' }, { name: 'Home', icon: '' }]
  const pages = [page('a', 'Work'), page('b', 'Home')]
  const result = removeFolder(folders, pages, 'Work')
  assert.equal(result.ok, true)
  assert.deepEqual(result.folders.map(folder => folder.name), ['Home'])
  assert.equal(result.pages.find(entry => entry.id === 'a').group, DEFAULT_FOLDER)
  assert.equal(removeFolder(folders, pages, DEFAULT_FOLDER).ok, false)
  assert.equal(removeFolder(folders, pages, 'Nope').ok, false)
})

test('reorderFolder swaps neighbours and stops at the edges', () => {
  const folders = [{ name: 'A', icon: '' }, { name: 'B', icon: '' }]
  assert.deepEqual(reorderFolder(folders, 'B', 'up').folders.map(folder => folder.name), ['B', 'A'])
  assert.equal(reorderFolder(folders, 'A', 'up').moved, false)
  assert.equal(reorderFolder(folders, 'B', 'down').moved, false)
  assert.equal(reorderFolder(folders, 'X', 'up').ok, false)
})

test('movePageToFolder drops the page at the end of the target group', () => {
  const pages = [page('a', 'A'), page('b', 'B'), page('c', 'A'), page('d', 'B')]
  const result = movePageToFolder(pages, 'a', 'B')
  assert.equal(result.ok, true)
  assert.deepEqual(result.pages.map(entry => entry.id), ['b', 'c', 'd', 'a'])
  assert.equal(movePageToFolder(pages, 'a', 'A').moved, false)
  assert.equal(movePageToFolder(pages, 'zz', 'B').ok, false)
})

test('ensureFolder appends only once', () => {
  const folders = [{ name: 'A', icon: '' }]
  assert.equal(ensureFolder(folders, 'A').length, 1)
  assert.deepEqual(ensureFolder(folders, 'B').map(folder => folder.name), ['A', 'B'])
  assert.equal(ensureFolder(folders, ' ').length, 1)
})
