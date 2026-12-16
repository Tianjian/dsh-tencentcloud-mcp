import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AssumeRoleError,
  assumeRole,
  buildAssumeRoleRequest,
  parseAssumeRoleResponse,
  STS_CREDENTIAL_REFS,
  STS_ENDPOINT,
  STS_REFRESH_RETRY_MS,
  StsCredentialManager,
} from '../lib/sts.js'
import { validateConfig } from '../lib/tencent.js'

const ROLE_ARN = 'qcs::cam::uin/100000000001:roleName/mcp-role'
const baseSettings = (overrides = {}) => validateConfig({
  region: 'ap-guangzhou',
  uvxPath: process.execPath,
  npxPath: process.execPath,
  stsRoleArn: ROLE_ARN,
  ...overrides,
})

function memoryCredentials(initial = {}) {
  const store = new Map(Object.entries(initial))
  const writes = []
  const removals = []
  return {
    store,
    writes,
    removals,
    async resolve(ref) {
      const value = store.get(ref)
      return value === undefined ? undefined : { value, source: 'test' }
    },
    async set(ref, value) {
      writes.push([ref, value])
      store.set(ref, value)
    },
    async unset(ref) {
      removals.push(ref)
      store.delete(ref)
    },
  }
}

function fakeClockTimers(startMs = 1_700_000_000_000) {
  let nowMs = startMs
  let nextId = 1
  const timers = new Map()
  return {
    now: () => nowMs,
    setNow(value) { nowMs = value },
    timers,
    setTimer(fn, delayMs) {
      const id = nextId++
      timers.set(id, { fn, delayMs })
      return id
    },
    clearTimer(id) { timers.delete(id) },
    async fireNext() {
      const entry = [...timers.entries()][0]
      assert.ok(entry, 'expected a scheduled timer')
      timers.delete(entry[0])
      entry[1].fn()
    },
  }
}

async function settle(manager) {
  while (manager.inflight !== null) await manager.inflight
}

function responseFor(nowMs, suffix = '1') {
  return {
    Response: {
      Credentials: {
        TmpSecretId: `TMP_ID_${suffix}`,
        TmpSecretKey: `TMP_KEY_${suffix}`,
        Token: `SESSION_TOKEN_${suffix}`,
      },
      ExpiredTime: Math.floor(nowMs / 1000) + 3600,
      Expiration: new Date(nowMs + 3600_000).toISOString(),
      RequestId: 'request-id',
    },
  }
}

test('TC3 AssumeRole request matches the official Tencent Cloud SDK signature', () => {
  const request = buildAssumeRoleRequest({
    secretId: 'AKIDEXAMPLE',
    secretKey: 'SECRETEXAMPLE',
    roleArn: ROLE_ARN,
    roleSessionName: 'dsh-test',
    durationSeconds: 3600,
    region: 'ap-guangzhou',
    timestamp: 1700000000,
  })
  assert.equal(request.url, STS_ENDPOINT)
  assert.equal(request.headers['X-TC-Action'], 'AssumeRole')
  assert.equal(request.headers['X-TC-Version'], '2018-08-13')
  assert.equal(request.headers['X-TC-Region'], 'ap-guangzhou')
  assert.equal(request.headers['X-TC-Timestamp'], '1700000000')
  assert.equal(
    request.headers.Authorization,
    'TC3-HMAC-SHA256 Credential=AKIDEXAMPLE/2023-11-14/sts/tc3_request, SignedHeaders=content-type;host, Signature=003bfccc753324da8a1cef17892851e6b0fba619a992c652c8306d6f7dcd0678',
  )
  assert.equal(request.headers.Authorization.includes('SECRETEXAMPLE'), false)
  assert.equal(request.body, JSON.stringify({
    RoleArn: ROLE_ARN,
    RoleSessionName: 'dsh-test',
    DurationSeconds: 3600,
  }))
})

test('parses valid STS credentials and rejects error or malformed responses', () => {
  const nowMs = 1_700_000_000_000
  const parsed = parseAssumeRoleResponse(responseFor(nowMs, 'valid'), nowMs)
  assert.deepEqual(parsed, {
    secretId: 'TMP_ID_valid',
    secretKey: 'TMP_KEY_valid',
    token: 'SESSION_TOKEN_valid',
    expiresAt: 1_700_003_600_000,
  })
  assert.throws(
    () => parseAssumeRoleResponse({ Response: { Error: { Code: 'UnauthorizedOperation', Message: 'denied' } } }),
    (error) => error instanceof AssumeRoleError && /UnauthorizedOperation: denied/.test(error.message),
  )
  assert.throws(
    () => parseAssumeRoleResponse({ Response: { Credentials: { TmpSecretId: 'x' } } }),
    /incomplete credentials/,
  )
  assert.throws(
    () => parseAssumeRoleResponse({ Response: { ...responseFor(nowMs).Response, ExpiredTime: nowMs / 1000 - 1 } }, nowMs),
    /expired or invalid/,
  )
})

test('assumeRole posts the signed request without exposing the bootstrap SecretKey', async () => {
  const nowMs = 1_700_000_000_000
  let seen
  const fetchImpl = async (url, options) => {
    seen = { url, options }
    return { ok: true, status: 200, text: async () => JSON.stringify(responseFor(nowMs, 'http')) }
  }
  const minted = await assumeRole({
    secretId: 'BOOTSTRAP_ID',
    secretKey: 'BOOTSTRAP_SECRET',
    roleArn: ROLE_ARN,
    roleSessionName: 'dsh-test',
    durationSeconds: 3600,
    region: 'ap-guangzhou',
    now: () => nowMs,
    fetchImpl,
  })
  assert.equal(minted.secretId, 'TMP_ID_http')
  assert.equal(minted.token, 'SESSION_TOKEN_http')
  assert.equal(seen.url, STS_ENDPOINT)
  assert.equal(seen.options.method, 'POST')
  assert.equal(JSON.stringify(seen.options.headers).includes('BOOTSTRAP_SECRET'), false)
  assert.equal(seen.options.body.includes('BOOTSTRAP_SECRET'), false)
  assert.equal(seen.options.headers.Authorization.startsWith('TC3-HMAC-SHA256 Credential=BOOTSTRAP_ID/'), true)
})

test('STS manager caches temporary credentials, refreshes before expiry, and never returns secret values in status', async () => {
  const clock = fakeClockTimers()
  const credentials = memoryCredentials({
    TENCENTCLOUD_SECRET_ID: 'BOOTSTRAP_ID',
    TENCENTCLOUD_SECRET_KEY: 'BOOTSTRAP_SECRET',
  })
  let calls = 0
  const fetchImpl = async (_url, options) => {
    calls++
    assert.equal(options.body.includes('BOOTSTRAP_SECRET'), false)
    const suffix = String(calls)
    return { ok: true, status: 200, text: async () => JSON.stringify(responseFor(clock.now(), suffix)) }
  }
  const manager = new StsCredentialManager({
    credentials,
    settings: baseSettings(),
    now: clock.now,
    fetchImpl,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })

  await manager.start()
  assert.equal(calls, 1)
  assert.equal(manager.state, 'active')
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.secretId), 'TMP_ID_1')
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.secretKey), 'TMP_KEY_1')
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.token), 'SESSION_TOKEN_1')
  assert.equal(credentials.store.get('TENCENTCLOUD_SECRET_ID'), 'BOOTSTRAP_ID')
  assert.equal(credentials.store.get('TENCENTCLOUD_SECRET_KEY'), 'BOOTSTRAP_SECRET')
  assert.equal(credentials.writes.some(([ref]) => ref === 'TENCENTCLOUD_SECRET_ID' || ref === 'TENCENTCLOUD_SECRET_KEY'), false)
  assert.equal(clock.timers.size, 1)
  assert.equal([...clock.timers.values()][0].delayMs, 3_300_000)
  const snapshot = manager.snapshot()
  assert.equal(snapshot.state, 'active')
  assert.equal(snapshot.expiresAt, 1_700_003_600_000)
  assert.equal(snapshot.lastRefreshAt, clock.now())
  assert.equal(snapshot.roleArn, ROLE_ARN)
  const serialized = JSON.stringify(snapshot)
  for (const secret of ['BOOTSTRAP_ID', 'BOOTSTRAP_SECRET', 'TMP_ID_1', 'TMP_KEY_1', 'SESSION_TOKEN_1']) {
    assert.equal(serialized.includes(secret), false)
  }

  clock.setNow(clock.now() + 3_300_000)
  const removalsBeforeRefresh = credentials.removals.length
  await clock.fireNext()
  await settle(manager)
  assert.equal(calls, 2)
  assert.equal(credentials.removals.length >= removalsBeforeRefresh + 3, true)
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.secretId), 'TMP_ID_2')
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.secretKey), 'TMP_KEY_2')
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.token), 'SESSION_TOKEN_2')
  assert.equal(credentials.store.get('TENCENTCLOUD_SECRET_ID'), 'BOOTSTRAP_ID')
  assert.equal([...clock.timers.values()][0].delayMs, 3_300_000)

  manager.dispose()
  assert.equal(clock.timers.size, 0)
})

test('STS manager waits for bootstrap credentials, clears stale derived refs, and retries after failures', async () => {
  const clock = fakeClockTimers()
  const credentials = memoryCredentials({
    [STS_CREDENTIAL_REFS.secretId]: 'STALE_ID',
    [STS_CREDENTIAL_REFS.secretKey]: 'STALE_KEY',
    [STS_CREDENTIAL_REFS.token]: 'STALE_TOKEN',
  })
  let calls = 0
  let fail = false
  const fetchImpl = async () => {
    calls++
    if (fail) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ Response: { Error: { Code: 'UnauthorizedOperation', Message: 'denied' } } }) }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(responseFor(clock.now(), 'retry')) }
  }
  const manager = new StsCredentialManager({
    credentials,
    settings: baseSettings(),
    now: clock.now,
    fetchImpl,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })

  await manager.start()
  assert.equal(calls, 0)
  assert.equal(manager.state, 'waiting-credentials')
  assert.equal(credentials.store.has(STS_CREDENTIAL_REFS.token), false)
  assert.equal(clock.timers.size, 0)
  assert.equal(JSON.stringify(manager.snapshot()).includes('STALE'), false)

  credentials.store.set('TENCENTCLOUD_SECRET_ID', 'BOOTSTRAP_ID')
  credentials.store.set('TENCENTCLOUD_SECRET_KEY', 'BOOTSTRAP_SECRET')
  fail = true
  manager.notifyBaseCredentialsChanged()
  await settle(manager)
  assert.equal(calls, 1)
  assert.equal(manager.state, 'error')
  assert.match(manager.snapshot().lastError, /UnauthorizedOperation: denied/)
  assert.equal(JSON.stringify(manager.snapshot()).includes('BOOTSTRAP_SECRET'), false)
  assert.equal(clock.timers.size, 1)
  assert.equal([...clock.timers.values()][0].delayMs, STS_REFRESH_RETRY_MS)

  fail = false
  await clock.fireNext()
  await settle(manager)
  assert.equal(calls, 2)
  assert.equal(manager.state, 'active')
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.token), 'SESSION_TOKEN_retry')
  assert.equal('lastError' in manager.snapshot(), false)
  manager.dispose()
})

test('a failed refresh keeps still-valid cached credentials until they expire', async () => {
  const clock = fakeClockTimers()
  const credentials = memoryCredentials({
    TENCENTCLOUD_SECRET_ID: 'BOOTSTRAP_ID',
    TENCENTCLOUD_SECRET_KEY: 'BOOTSTRAP_SECRET',
  })
  let calls = 0
  const fetchImpl = async () => {
    calls++
    if (calls >= 2) throw new Error('temporary network failure')
    return { ok: true, status: 200, text: async () => JSON.stringify(responseFor(clock.now(), String(calls))) }
  }
  const manager = new StsCredentialManager({
    credentials,
    settings: baseSettings(),
    now: clock.now,
    fetchImpl,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })
  await manager.start()
  assert.equal(manager.state, 'active')
  clock.setNow(clock.now() + 3_300_000)
  await clock.fireNext()
  await settle(manager)
  assert.equal(manager.state, 'error')
  assert.equal(manager.snapshot().expiresAt, 1_700_003_600_000)
  assert.equal(credentials.store.get(STS_CREDENTIAL_REFS.token), 'SESSION_TOKEN_1')
  assert.equal([...clock.timers.values()][0].delayMs, STS_REFRESH_RETRY_MS)

  // Advance beyond the cached expiry; the next failed retry removes the stale triple.
  clock.setNow(manager.snapshot().expiresAt + 1)
  await clock.fireNext()
  await settle(manager)
  assert.equal(credentials.store.has(STS_CREDENTIAL_REFS.token), false)
  assert.equal('expiresAt' in manager.snapshot(), false)
  manager.dispose()
})
