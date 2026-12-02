import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

/** Load the browser bundle in a VM and return its `apply` with a fake Host face. */
async function loadClient() {
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load: entry => { registration = entry } } },
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      removeEventListener() {},
      createElement: () => ({ dataset: {}, append() {}, remove() {}, style: {} }),
      head: { append() {}, appendChild() {} },
      body: { appendChild() {} },
      querySelectorAll: () => [],
    },
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => '' }),
    Element: class Element {},
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(registration, 'client bundle must register itself')

  const react = {
    createElement: () => null,
    useState: value => [value, () => {}],
    useEffect: () => {},
    useMemo: factory => factory(),
    useRef: value => ({ current: value }),
    useCallback: factory => factory,
  }
  const module = registration.factory(() => react)
  return { module, id: registration.id }
}

/** Minimal Host face: records slot/tab registrations without rendering anything. */
function fakeCtx(record) {
  return {
    slots: {
      inject(name, callback) {
        record.injects.push(name)
        const result = callback()
        if (result !== null && typeof result === 'object' && typeof result[Symbol.iterator] === 'function') {
          for (const item of result) void item
        }
        return () => {}
      },
      register(options) {
        record.slots.push(`${options.name}:${options.key ?? options.id ?? ''}`)
        return () => {}
      },
    },
    sidebarRightTabs: {
      register(options) {
        record.tabs.push(options.kind)
        return () => {}
      },
    },
    sidebarRight: { openTab() {} },
    locale: {
      register() {},
      bind: () => key => key,
    },
    layout: { selectPanel() {} },
    effect(callback) {
      callback()
      return () => {}
    },
  }
}

test('the client bundle registers its navigation row, panel and tab types', async () => {
  const { module, id } = await loadClient()
  assert.equal(typeof module.apply, 'function')

  const record = { injects: [], slots: [], tabs: [] }
  module.apply(fakeCtx(record))

  assert.deepEqual(record.injects.sort(), [
    'main',
    'sidebar.panellist',
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab.title',
  ])
  assert.deepEqual(record.tabs.sort(), ['custom-page', 'custom-page-shelf'])
  assert.ok(record.slots.some(entry => entry.startsWith('main:pages')))
  assert.ok(record.slots.some(entry => entry.startsWith('sidebar.right.pane.tab:dsh-workbench/page')))
  assert.equal(id, 'dsh-workbench')
})
