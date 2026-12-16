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
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'remote', 'remote.credentials'])

  const registrations = []
  const dictionaries = []
  const injectedSlots = []
  const credentialCalls = []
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
    remote: {
      credentials: {
        async set(ref, value) {
          credentialCalls.push(['set', ref, value])
          if (value === 'fail') return { ok: false, error: { message: 'x'.repeat(500) } }
          return { ok: true }
        },
        async unset(ref) {
          credentialCalls.push(['unset', ref])
          return { ok: true }
        },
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
  assert.equal(typeof main.options.inject, 'function')
  const injected = main.options.inject()
  assert.equal(typeof injected.saveCredential, 'function')
  assert.equal(typeof injected.clearCredential, 'function')
  assert.deepEqual(await injected.saveCredential('TENCENTCLOUD_SECRET_ID', 'test-value'), { ok: true })
  assert.deepEqual(await injected.clearCredential('TENCENTCLOUD_SECRET_ID'), { ok: true })
  const failure = await injected.saveCredential('TENCENTCLOUD_SECRET_ID', 'fail')
  assert.equal(failure.ok, false)
  assert.equal(failure.message.length, 300)
  assert.ok(failure.message.endsWith('…'))
  assert.deepEqual(await injected.saveCredential('', 'test-value'), {
    ok: false,
    message: 'tencentcloud-mcp:error.missingRef',
  })
  assert.deepEqual(credentialCalls, [
    ['set', 'TENCENTCLOUD_SECRET_ID', 'test-value'],
    ['unset', 'TENCENTCLOUD_SECRET_ID'],
    ['set', 'TENCENTCLOUD_SECRET_ID', 'fail'],
  ])

  const icon = sidebar.component({ size: 18 })
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 18)
  assert.equal(icon.props['aria-hidden'], true)

  const page = main.component({
    t: (key) => key,
    saveCredential: injected.saveCredential,
    clearCredential: injected.clearCredential,
  })
  assert.equal(page.type, 'div')
  assert.equal(page.props.className, 'dsh-tc-page')
})
