import { test } from 'node:test'
import assert from 'node:assert/strict'

test('client module registers the sidebar entry, main panel, and matching dictionaries', async () => {
  let registration
  globalThis.window = {
    __ModuleLoader__: {
      load(record) {
        registration = record
      },
    },
  }
  await import('../client.js')

  assert.equal(registration.id, 'dsh-tencentcloud-mcp')
  const react = {
    createElement: (...args) => ({ type: args[0], props: args[1], children: args.slice(2) }),
    Fragment: 'Fragment',
    useCallback: (fn) => fn,
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
  }
  const plugin = registration.factory((id) => {
    if (id === 'react') return react
    throw new Error(`unexpected module request: ${id}`)
  })
  assert.deepEqual(plugin.inject, ['slots', 'locale'])

  const registrations = []
  const dictionaries = []
  const injectedSlots = []
  const ctx = {
    effect(callback) {
      return callback()
    },
    locale: {
      bind(namespace) {
        return (key) => `${namespace}:${key}`
      },
      register(namespace, dicts) {
        dictionaries.push({ namespace, dicts })
        return () => {}
      },
    },
    slots: {
      inject(slot, callback) {
        injectedSlots.push(slot)
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)

  assert.deepEqual(injectedSlots.sort(), ['main', 'sidebar.panellist'])
  assert.equal(dictionaries.length, 1)
  const { namespace, dicts } = dictionaries[0]
  assert.equal(namespace, 'tencentcloud-mcp')
  assert.deepEqual(Object.keys(dicts.en).sort(), Object.keys(dicts.zh).sort())
  for (const key of Object.keys(dicts.en)) {
    assert.ok(dicts.zh[key].length > 0, `missing zh translation for ${key}`)
  }

  const sidebar = registrations.find((entry) => entry.options.name === 'sidebar.panellist')
  const main = registrations.find((entry) => entry.options.name === 'main')
  assert.equal(sidebar.options.id, 'tencentcloud-mcp')
  assert.equal(sidebar.options.order, 25)
  assert.equal(sidebar.options.locale, 'tencentcloud-mcp')
  assert.equal(typeof sidebar.options.label, 'function')
  assert.equal(sidebar.options.label(), 'tencentcloud-mcp:panel')
  assert.equal(main.options.key, 'tencentcloud-mcp')
  assert.equal(main.options.locale, 'tencentcloud-mcp')

  const icon = sidebar.component({ size: 18 })
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 18)
  assert.equal(icon.props['aria-hidden'], true)

  const page = main.component({ t: (key) => key })
  assert.equal(page.type, 'div')
  assert.equal(page.props.className, 'dsh-tc-page')
})
