import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildServerDefinitions,
  describeServerStatus,
  formatStatus,
  resolveExecutable,
  validateConfig,
} from '../lib/tencent.js'

const baseConfig = () => validateConfig({
  region: 'ap-guangzhou',
  enableCvm: true,
  enableTat: true,
  enableLighthouse: true,
  enableCos: false,
  enableAs: false,
  cosBucket: '',
  cosDatasetName: '',
  cosRegion: '',
  toolLoading: 'on-demand',
  secretIdRef: 'TENCENTCLOUD_SECRET_ID',
  secretKeyRef: 'TENCENTCLOUD_SECRET_KEY',
  uvxPath: process.execPath,
  npxPath: process.execPath,
  startupTimeoutMs: 90000,
  announceToAgent: true,
})

test('validates config and rejects malformed credential refs', () => {
  assert.equal(baseConfig().region, 'ap-guangzhou')
  assert.throws(() => validateConfig({ secretIdRef: 'bad-ref' }), /secretIdRef/)
  assert.throws(() => validateConfig({ toolLoading: 'lazy' }), /toolLoading/)
  assert.throws(() => validateConfig({ region: '   ' }), /region/)
})

test('builds official server definitions with credential templates', () => {
  const defs = buildServerDefinitions(baseConfig(), { path: process.env.PATH, execPath: process.execPath })
  const byService = Object.fromEntries(defs.map((def) => [def.service, def]))
  assert.deepEqual(Object.keys(byService), ['cvm', 'tat', 'lighthouse', 'cos', 'as'])
  assert.equal(byService.cvm.enabled, true)
  assert.equal(byService.cvm.serverName, 'tencent_cvm')
  assert.deepEqual(byService.cvm.args, ['--with', 'mcp<2', 'mcp-server-cvm'])
  assert.equal(byService.cvm.env.TENCENTCLOUD_SECRET_ID, '${credential:TENCENTCLOUD_SECRET_ID}')
  assert.equal(byService.cvm.env.TENCENTCLOUD_SECRET_KEY, '${credential:TENCENTCLOUD_SECRET_KEY}')
  assert.equal(byService.cvm.env.TENCENTCLOUD_REGION, 'ap-guangzhou')
  assert.equal(byService.cvm.skipReason, null)
  assert.equal(byService.cos.enabled, false)
  assert.deepEqual(byService.lighthouse.args, ['-y', 'lighthouse-mcp-server'])
})

test('enabling COS requires a bucket and embeds config in one argv element', () => {
  const withoutBucket = buildServerDefinitions(validateConfig({
    ...baseConfig(),
    enableCos: true,
    cosBucket: '',
  }), { path: process.env.PATH, execPath: process.execPath })
  const cosMissing = withoutBucket.find((def) => def.service === 'cos')
  assert.match(cosMissing.skipReason, /cosBucket/)

  const withBucket = buildServerDefinitions(validateConfig({
    ...baseConfig(),
    enableCos: true,
    cosBucket: 'bucket-123456',
    cosDatasetName: 'dataset-a',
    cosRegion: 'ap-beijing',
  }), { path: process.env.PATH, execPath: process.execPath })
  const cos = withBucket.find((def) => def.service === 'cos')
  assert.equal(cos.skipReason, null)
  assert.equal(cos.args[0], '-y')
  assert.equal(cos.args[1], 'cos-mcp')
  assert.equal(cos.args.length, 3)
  const prefix = '--cos-config='
  assert.ok(cos.args[2].startsWith(prefix))
  const parsed = JSON.parse(cos.args[2].slice(prefix.length))
  assert.deepEqual(parsed, {
    Region: 'ap-beijing',
    Bucket: 'bucket-123456',
    SecretId: '${credential:TENCENTCLOUD_SECRET_ID}',
    SecretKey: '${credential:TENCENTCLOUD_SECRET_KEY}',
    DatasetName: 'dataset-a',
  })
})

test('reports a missing executable as a skip reason', () => {
  const defs = buildServerDefinitions(validateConfig({
    ...baseConfig(),
    uvxPath: '/definitely/not/here/uvx',
  }), { path: process.env.PATH, execPath: process.execPath })
  const cvm = defs.find((def) => def.service === 'cvm')
  assert.match(cvm.skipReason, /was not found/)
  assert.equal(cvm.command, null)
})

test('resolves executables from PATH and reports missing commands', () => {
  const resolved = resolveExecutable(process.execPath)
  assert.equal(resolved, process.execPath)
  assert.equal(resolveExecutable('definitely-not-a-real-command-xyz'), null)
})

test('formats status without secret values', () => {
  const text = formatStatus({
    settings: { ...baseConfig(), toolLoading: 'on-demand' },
    registered: [{ service: 'cvm', serverName: 'tencent_cvm' }],
    skipped: [{ service: 'cos', serverName: 'tencent_cos', reason: 'config.cosBucket must be set before enabling COS' }],
    live: [{ name: 'tencent_cvm', status: { state: 'connected', toolCount: 34 } }],
    credentials: {
      secretId: { ref: 'TENCENTCLOUD_SECRET_ID', configured: true, source: 'store' },
      secretKey: { ref: 'TENCENTCLOUD_SECRET_KEY', configured: true, source: 'store' },
    },
  })
  assert.match(text, /cvm \(tencent_cvm\): connected \(34 tools\)/)
  assert.match(text, /Skipped services/)
  assert.match(text, /load_tools/)
  assert.doesNotMatch(text, /secret-value/)
})

test('describes connection states concisely', () => {
  assert.equal(describeServerStatus({ state: 'connected', toolCount: 7 }), 'connected (7 tools)')
  assert.match(
    describeServerStatus({ state: 'waiting-credentials', lastError: 'missing' }),
    /waiting for credentials/,
  )
  assert.match(
    describeServerStatus({ state: 'reconnecting', attempt: 2, maxAttempts: 10, nextRetryAtMs: 1, lastError: 'down' }),
    /reconnecting \(attempt 2\/10\): down/,
  )
})
