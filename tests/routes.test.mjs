import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../index.js'

/** Boot the Host half against a temporary profile directory and capture its route. */
async function mount(config = { proxyPorts: [8765], seed: false }) {
  const dir = await mkdtemp(join(tmpdir(), 'workbench-'))
  await mkdir(join(dir, 'data'), { recursive: true })
  const routes = []
  const ctx = {
    get: name => (name === 'profileContext' ? { dir } : undefined),
    effect: callback => { const dispose = callback(); return () => { if (typeof dispose === 'function') dispose() } },
    webServer: { register: route => { routes.push(route); return () => {} } },
    tools: { register: () => ({}) },
  }
  apply(ctx, config)
  assert.equal(routes.length, 1)

  const call = async (method, path, body, headers = {}) => {
    const payload = body === undefined ? '' : JSON.stringify(body)
    const req = Readable.from(payload === '' ? [] : [Buffer.from(payload)])
    req.method = method
    req.url = path
    req.headers = { 'x-page-shelf-request': '1', ...headers }
    const res = {
      status: 0,
      headers: {},
      body: '',
      writeHead(status, headerMap) { this.status = status; this.headers = headerMap },
      end(chunk) { if (chunk !== undefined) this.body += chunk },
    }
    await routes[0].handler(req, res)
    return { status: res.status, json: res.body === '' ? undefined : JSON.parse(res.body) }
  }

  return { dir, call }
}

test('catalog answers with a token and empty folders', async () => {
  const { dir, call } = await mount()
  const { status, json } = await call('GET', '/custom-pages/catalog')
  assert.equal(status, 200)
  assert.equal(typeof json.token, 'string')
  assert.ok(json.token.length > 10)
  assert.deepEqual(json.pages, [])
  assert.deepEqual(json.folders, [])
  assert.ok(json.store.startsWith(dir))
})

test('mutations without the session token are refused', async () => {
  const { call } = await mount()
  const { status } = await call('POST', '/custom-pages/folder', { action: 'create', name: 'A' })
  assert.equal(status, 403)
})

test('folders can be created, ordered and deleted', async () => {
  const { call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }

  assert.equal((await call('POST', '/custom-pages/folder', { action: 'create', name: 'A' }, headers)).status, 200)
  assert.equal((await call('POST', '/custom-pages/folder', { action: 'create', name: 'B' }, headers)).status, 200)
  assert.equal((await call('POST', '/custom-pages/folder', { action: 'create', name: 'A' }, headers)).status, 400)

  await call('POST', '/custom-pages/folder', { action: 'move', name: 'B', direction: 'up' }, headers)
  const moved = await call('GET', '/custom-pages/catalog')
  assert.deepEqual(moved.json.folders.map(folder => folder.name), ['B', 'A'])

  const removed = await call('POST', '/custom-pages/folder', { action: 'remove', name: 'B' }, headers)
  assert.equal(removed.status, 200)
  assert.deepEqual(removed.json.folders.map(folder => folder.name), ['A'])
})

test('adding a page rejects missing files and records a real one', async () => {
  const { dir, call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }

  const missing = await call('POST', '/custom-pages/add', { target: join(dir, 'nope.html') }, headers)
  assert.equal(missing.status, 400)

  const page = join(dir, 'demo.html')
  await writeFile(page, '<h1>demo</h1>')
  const added = await call('POST', '/custom-pages/add', { target: page, title: 'Demo', group: 'Work' }, headers)
  assert.equal(added.status, 200)
  assert.equal(added.json.page.kind, 'html')
  assert.equal(added.json.page.group, 'Work')

  const duplicate = await call('POST', '/custom-pages/add', { target: page }, headers)
  assert.equal(duplicate.status, 409)
})

test('remove returns an undo token that restores the page', async () => {
  const { dir, call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  const page = join(dir, 'demo.html')
  await writeFile(page, '<h1>demo</h1>')
  await call('POST', '/custom-pages/add', { target: page, title: 'Demo' }, headers)

  const { json: afterAdd } = await call('GET', '/custom-pages/catalog')
  const id = afterAdd.pages[0].id
  const removed = await call('POST', '/custom-pages/remove', { id }, headers)
  assert.equal(removed.status, 200)
  assert.equal(typeof removed.json.undo, 'string')

  const restored = await call('POST', '/custom-pages/undo', { token: removed.json.undo }, headers)
  assert.equal(restored.status, 200)
  assert.equal(restored.json.pages.length, 1)

  const again = await call('POST', '/custom-pages/undo', { token: removed.json.undo }, headers)
  assert.equal(again.status, 404)
})

test('the loopback proxy refuses ports outside the allowlist', async () => {
  const { call } = await mount()
  const { status, json } = await call('GET', '/custom-pages/local/9999/')
  assert.equal(status, 403)
  assert.match(json.message, /proxyPorts/)
})

test('the catalog survives a write and keeps a backup', async () => {
  const { dir, call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  await call('POST', '/custom-pages/folder', { action: 'create', name: 'A' }, headers)
  await call('POST', '/custom-pages/folder', { action: 'create', name: 'B' }, headers)
  const store = join(dir, 'data', 'custom-pages.json')
  const parsed = JSON.parse(await readFile(store, 'utf8'))
  assert.equal(parsed.version, 2)
  assert.deepEqual(parsed.folders.map(folder => folder.name), ['A', 'B'])
  const backup = JSON.parse(await readFile(`${store}.bak1`, 'utf8'))
  assert.deepEqual(backup.folders.map(folder => folder.name), ['A'])
})


test('a folder carries an emoji icon', async () => {
  const { call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  await call('POST', '/custom-pages/folder', { action: 'create', name: 'Work' }, headers)
  const icon = await call('POST', '/custom-pages/folder', { action: 'icon', name: 'Work', icon: '💼' }, headers)
  assert.equal(icon.status, 200)
  assert.equal(icon.json.folders.find(folder => folder.name === 'Work').icon, '💼')
  assert.equal((await call('POST', '/custom-pages/folder', { action: 'icon', name: 'Nope', icon: 'x' }, headers)).status, 404)
})

test('backups can be listed and restored', async () => {
  const { call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  await call('POST', '/custom-pages/folder', { action: 'create', name: 'A' }, headers)
  await call('POST', '/custom-pages/folder', { action: 'create', name: 'B' }, headers)

  const listed = await call('GET', '/custom-pages/backups')
  assert.equal(listed.status, 200)
  assert.ok(listed.json.backups.some(entry => entry.slot === 1))

  // bak1 holds the document from before the last write, i.e. only folder A.
  const restored = await call('POST', '/custom-pages/restore-backup', { slot: 1 }, headers)
  assert.equal(restored.status, 200)
  assert.deepEqual(restored.json.folders.map(folder => folder.name), ['A'])

  assert.equal((await call('POST', '/custom-pages/restore-backup', { slot: 9 }, headers)).status, 400)
})


test('dropping a page onto a page in another folder moves it there', async () => {
  const { dir, call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  for (const name of ['a', 'b', 'c']) await writeFile(join(dir, name + '.html'), '<h1>x</h1>')
  await call('POST', '/custom-pages/add', { target: join(dir, 'a.html'), title: 'A', group: 'One' }, headers)
  await call('POST', '/custom-pages/add', { target: join(dir, 'b.html'), title: 'B', group: 'Two' }, headers)
  await call('POST', '/custom-pages/add', { target: join(dir, 'c.html'), title: 'C', group: 'Two' }, headers)

  const before = await call('GET', '/custom-pages/catalog')
  const a = before.json.pages.find(page => page.title === 'A')
  const b = before.json.pages.find(page => page.title === 'B')

  const moved = await call('POST', '/custom-pages/move', { id: a.id, targetId: b.id }, headers)
  assert.equal(moved.status, 200)
  const order = moved.json.pages.map(page => page.title)
  assert.deepEqual(order, ['A', 'B', 'C'])
  assert.equal(moved.json.pages.find(page => page.title === 'A').group, 'Two')
})


test('a stale revision is refused with 409', async () => {
  const { call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  await call('POST', '/custom-pages/folder', { action: 'create', name: 'A' }, headers)
  const { json: fresh } = await call('GET', '/custom-pages/catalog')
  assert.ok(fresh.rev.length > 0)

  assert.equal((await call('POST', '/custom-pages/folder', { action: 'create', name: 'B', rev: fresh.rev }, headers)).status, 200)
  // Same rev again: the catalog changed underneath.
  const stale = await call('POST', '/custom-pages/folder', { action: 'create', name: 'C', rev: fresh.rev }, headers)
  assert.equal(stale.status, 409)
  assert.match(stale.json.message, /刷新/)
  assert.notEqual(stale.json.rev, fresh.rev)
})

test('the change log records mutations', async () => {
  const { call } = await mount()
  const { json: catalog } = await call('GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  await call('POST', '/custom-pages/folder', { action: 'create', name: 'A' }, headers)
  const log = await call('GET', '/custom-pages/log')
  assert.equal(log.status, 200)
  assert.ok(log.json.entries.some(entry => entry.method === 'POST' && entry.path === '/custom-pages/folder'))
})

test('undo records survive a Host restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workbench-'))
  await mkdir(join(dir, 'data'), { recursive: true })
  const boot = () => {
    const routes = []
    const ctx = {
      get: name => (name === 'profileContext' ? { dir } : undefined),
      effect: callback => { const dispose = callback(); return () => { if (typeof dispose === 'function') dispose() } },
      webServer: { register: route => { routes.push(route); return () => {} } },
      tools: { register: () => ({}) },
    }
    apply(ctx, { proxyPorts: [8765], seed: false })
    return routes[0].handler
  }
  const callOn = async (handler, method, path, body, headers = {}) => {
    const payload = body === undefined ? '' : JSON.stringify(body)
    const req = Readable.from(payload === '' ? [] : [Buffer.from(payload)])
    req.method = method
    req.url = path
    req.headers = { 'x-page-shelf-request': '1', ...headers }
    const res = { status: 0, body: '', writeHead(status) { this.status = status }, end(chunk) { if (chunk !== undefined) this.body += chunk } }
    await handler(req, res)
    return { status: res.status, json: res.body === '' ? undefined : JSON.parse(res.body) }
  }

  const first = boot()
  const { json: catalog } = await callOn(first, 'GET', '/custom-pages/catalog')
  const headers = { 'x-page-shelf-token': catalog.token }
  await writeFile(join(dir, 'a.html'), '<h1>a</h1>')
  await callOn(first, 'POST', '/custom-pages/add', { target: join(dir, 'a.html'), title: 'A' }, headers)
  const { json: withPage } = await callOn(first, 'GET', '/custom-pages/catalog')
  const removed = await callOn(first, 'POST', '/custom-pages/remove', { id: withPage.pages[0].id }, headers)
  assert.equal(removed.status, 200)

  // A fresh Host process reads the persisted undo file.
  const second = boot()
  const secondCatalog = await callOn(second, 'GET', '/custom-pages/catalog')
  const restored = await callOn(second, 'POST', '/custom-pages/undo', { token: removed.json.undo }, { 'x-page-shelf-token': secondCatalog.json.token })
  assert.equal(restored.status, 200)
  assert.equal(restored.json.pages.length, 1)
})


test('a fresh profile starts with the Example folder and a User Guide page', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workbench-'))
  await mkdir(join(dir, 'data'), { recursive: true })
  const routes = []
  const ctx = {
    get: name => (name === 'profileContext' ? { dir } : undefined),
    effect: callback => { const dispose = callback(); return () => { if (typeof dispose === 'function') dispose() } },
    webServer: { register: route => { routes.push(route); return () => {} } },
    tools: { register: () => ({}) },
  }
  apply(ctx, { proxyPorts: [8765] })

  const req = Readable.from([])
  req.method = 'GET'
  req.url = '/custom-pages/catalog'
  req.headers = {}
  const res = { status: 0, body: '', writeHead(status) { this.status = status }, end(chunk) { if (chunk !== undefined) this.body += chunk } }
  await routes[0].handler(req, res)

  const catalog = JSON.parse(res.body)
  assert.deepEqual(catalog.folders.map(folder => folder.name), ['Example'])
  assert.equal(catalog.pages.length, 1)
  assert.equal(catalog.pages[0].title, 'User Guide')
  assert.equal(catalog.pages[0].group, 'Example')
  assert.ok(catalog.pages[0].target.endsWith('docs/user-guide.html'))
})
