import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildServerDefinitions,
  collectStatus,
  createStatusResponse,
  describeServerStatus,
  formatStatus,
  OFFICIAL_PACKAGES,
  PYTHON_STS_SHIM_DIR,
  registerOfficialServers,
  resolveExecutable,
  validateConfig,
} from '../lib/tencent.js'
import { STS_CREDENTIAL_REFS } from '../lib/sts.js'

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
  startupTimeoutMs: 300000,
  announceToAgent: true,
})

test('validates config and rejects malformed credential refs', () => {
  assert.equal(baseConfig().region, 'ap-guangzhou')
  assert.equal(baseConfig().stsRoleArn, '')
  assert.equal(validateConfig({}).startupTimeoutMs, 300000)
  assert.throws(() => validateConfig({ secretIdRef: 'bad-ref' }), /secretIdRef/)
  assert.throws(() => validateConfig({ toolLoading: 'lazy' }), /toolLoading/)
  assert.throws(() => validateConfig({ region: '   ' }), /region/)
  assert.throws(() => validateConfig({ stsRoleSessionName: 'x' }), /stsRoleSessionName/)
  assert.throws(() => validateConfig({ stsRoleSessionName: 'invalid session' }), /stsRoleSessionName/)
  assert.throws(() => validateConfig({ stsDurationSeconds: 899 }), /stsDurationSeconds/)
  assert.throws(() => validateConfig({ stsDurationSeconds: 3600.5 }), /stsDurationSeconds/)
  assert.throws(() => validateConfig({ stsRefreshBeforeSeconds: 10 }), /stsRefreshBeforeSeconds/)
  assert.throws(() => validateConfig({ stsRefreshBeforeSeconds: 3600 }), /stsRefreshBeforeSeconds/)
})

test('builds official server definitions with credential templates', () => {
  const defs = buildServerDefinitions(baseConfig(), { path: process.env.PATH, execPath: process.execPath })
  const byService = Object.fromEntries(defs.map((def) => [def.service, def]))
  assert.deepEqual(Object.keys(byService), ['cvm', 'tat', 'lighthouse', 'cos', 'as'])
  assert.equal(byService.cvm.enabled, true)
  assert.equal(byService.cvm.serverName, 'tencent_cvm')
  assert.deepEqual(byService.cvm.args, ['--with', 'mcp<2', OFFICIAL_PACKAGES.cvm])
  assert.equal(byService.cvm.env.TENCENTCLOUD_SECRET_ID, '${credential:TENCENTCLOUD_SECRET_ID}')
  assert.equal(byService.cvm.env.TENCENTCLOUD_SECRET_KEY, '${credential:TENCENTCLOUD_SECRET_KEY}')
  assert.equal(byService.cvm.env.TENCENTCLOUD_REGION, 'ap-guangzhou')
  assert.equal('TENCENTCLOUD_TOKEN' in byService.cvm.env, false)
  assert.equal('PYTHONPATH' in byService.cvm.env, false)
  assert.equal(byService.cvm.skipReason, null)
  assert.equal(byService.cos.enabled, false)
  assert.deepEqual(byService.lighthouse.args, ['-y', OFFICIAL_PACKAGES.lighthouse])
  assert.match(OFFICIAL_PACKAGES.cvm, /^mcp-server-cvm==\d/)
  assert.match(OFFICIAL_PACKAGES.cos, /^cos-mcp@\d/)
})

test('STS mode uses separate temporary refs, passes the session token, and keeps bootstrap refs private', () => {
  const settings = validateConfig({
    ...baseConfig(),
    stsRoleArn: 'qcs::cam::uin/100000000001:roleName/mcp-role',
    enableCos: true,
    cosBucket: 'bucket-123456',
  })
  const defs = buildServerDefinitions(settings, { path: process.env.PATH, execPath: process.execPath })
  const byService = Object.fromEntries(defs.map((def) => [def.service, def]))
  for (const service of ['cvm', 'tat', 'as']) {
    const definition = byService[service]
    assert.equal(definition.env.TENCENTCLOUD_SECRET_ID, `\${credential:${STS_CREDENTIAL_REFS.secretId}}`)
    assert.equal(definition.env.TENCENTCLOUD_SECRET_KEY, `\${credential:${STS_CREDENTIAL_REFS.secretKey}}`)
    assert.equal(definition.env.TENCENTCLOUD_TOKEN, `\${credential:${STS_CREDENTIAL_REFS.token}}`)
    assert.equal(definition.env.PYTHONPATH, PYTHON_STS_SHIM_DIR)
  }
  assert.equal(byService.lighthouse.env.TENCENTCLOUD_TOKEN, `\${credential:${STS_CREDENTIAL_REFS.token}}`)
  assert.equal('PYTHONPATH' in byService.lighthouse.env, false)
  assert.equal(byService.cos.skipCode, 'stsUnsupported')
  assert.match(byService.cos.skipReason, /cos-mcp@1\.1\.1/)
  const serialized = JSON.stringify(defs)
  assert.equal(serialized.includes('${credential:TENCENTCLOUD_SECRET_ID}'), false)
  assert.equal(serialized.includes('${credential:TENCENTCLOUD_SECRET_KEY}'), false)
  assert.equal(serialized.includes('BOOTSTRAP'), false)
})

test('enabling COS requires a bucket and passes secrets through env, not argv', () => {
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
  assert.equal(cos.args[1], OFFICIAL_PACKAGES.cos)
  assert.equal(cos.args.length, 2)
  assert.ok(cos.args.every((arg) => !arg.includes('${credential:')))
  assert.deepEqual(cos.env, {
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
  assert.equal(cvm.skipCode, 'missingExecutable')
  assert.equal(cvm.skipDetail, '/definitely/not/here/uvx')
  assert.equal(cvm.command, null)
})

test('resolves executables from PATH and reports missing commands', () => {
  const resolved = resolveExecutable(process.execPath)
  assert.equal(resolved, process.execPath)
  assert.equal(resolveExecutable('definitely-not-a-real-command-xyz'), null)
})

test('resolves Windows commands through PATHEXT', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-tencentcloud-mcp-'))
  try {
    const executable = join(dir, 'sample-tool.exe')
    copyFileSync(process.execPath, executable)
    assert.equal(resolveExecutable('sample-tool', {
      path: dir,
      homedir: dir,
      execPath: join(dir, 'missing-runtime'),
      platform: 'win32',
      pathExt: '.COM;.EXE;.BAT;.CMD',
    }), executable)
    assert.equal(resolveExecutable('sample-tool', {
      path: dir,
      homedir: dir,
      execPath: join(dir, 'missing-runtime'),
      platform: 'linux',
    }), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('collects structured status shared by the tool and Web UI without secret values', async () => {
  const settings = baseConfig()
  const status = await collectStatus({
    settings,
    registered: [
      { service: 'cvm', serverName: 'tencent_cvm' },
      { service: 'tat', serverName: 'tencent_tat' },
    ],
    skipped: [{
      service: 'cos',
      serverName: 'tencent_cos',
      reason: 'config.cosBucket must be set before enabling COS',
      code: 'cosBucketMissing',
      detail: null,
    }],
    mcpManager: {
      list: () => [
        { name: 'tencent_cvm', status: { state: 'connected', toolCount: 34 } },
        { name: 'tencent_tat', status: { state: 'waiting-credentials', lastError: 'credential is not configured' } },
        { name: 'unrelated', status: { state: 'connected', toolCount: 1 } },
      ],
    },
    credentials: {
      describe: async (ref) => ref === 'TENCENTCLOUD_SECRET_ID'
        ? { configured: true, source: 'store' }
        : { configured: false },
    },
  })
  assert.equal(status.region, 'ap-guangzhou')
  assert.equal(status.toolLoading, 'on-demand')
  assert.deepEqual(status.credentials.secretId, {
    ref: 'TENCENTCLOUD_SECRET_ID',
    configured: true,
    source: 'store',
  })
  assert.deepEqual(status.credentials.secretKey, {
    ref: 'TENCENTCLOUD_SECRET_KEY',
    configured: false,
  })
  assert.equal(status.servers.length, 2)
  assert.deepEqual(status.servers[0], {
    service: 'cvm',
    serverName: 'tencent_cvm',
    state: 'connected',
    summary: 'connected (34 tools)',
    toolCount: 34,
  })
  assert.equal(status.servers[1].state, 'waiting-credentials')
  assert.equal(status.servers[1].summary, 'waiting for credentials')
  assert.equal(status.skipped[0].reason, 'config.cosBucket must be set before enabling COS')
  assert.equal(status.skipped[0].code, 'cosBucketMissing')

  const text = formatStatus(status)
  assert.match(text, /cvm \(tencent_cvm\): connected \(34 tools\)/)
  assert.match(text, /Skipped services/)
  assert.match(text, /load_tools/)
  assert.doesNotMatch(text, /test-dummy/)

  const response = createStatusResponse(status)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(await response.json(), status)

  const sts = {
    enabled: true,
    state: 'active',
    roleArn: 'qcs::cam::uin/100000000001:roleName/mcp-role',
    roleSessionName: 'dsh-tencentcloud-mcp',
    durationSeconds: 3600,
    refreshBeforeSeconds: 300,
    expiresAt: Date.UTC(2026, 11, 16, 13, 0, 0),
    lastRefreshAt: Date.UTC(2026, 11, 16, 12, 0, 0),
  }
  const stsStatus = await collectStatus({
    settings,
    registered: [],
    skipped: [],
    mcpManager: { list: () => [] },
    credentials: {
      describe: async () => ({ configured: true, source: 'file' }),
    },
    sts,
  })
  assert.deepEqual(stsStatus.sts, sts)
  const stsText = formatStatus(stsStatus)
  assert.match(stsText, /Credential mode: STS AssumeRole/)
  assert.match(stsText, /STS role: qcs::cam::uin\/100000000001:roleName\/mcp-role/)
  assert.match(stsText, /STS credentials: active, expires 2026-12-16T13:00:00\.000Z/)
  assert.match(stsText, /Bootstrap SecretId ref \(TENCENTCLOUD_SECRET_ID\): configured \(source: file\)/)
  assert.doesNotMatch(stsText, /TMP_ID|TMP_KEY|token=/i)

  assert.equal(
    formatStatus({ ...stsStatus, sts: { ...sts, state: 'error', lastError: 'UnauthorizedOperation: denied' } }).includes('refresh failed (UnauthorizedOperation: denied)'),
    true,
  )
})

test('describes connection states concisely', () => {
  assert.equal(describeServerStatus({ state: 'connected', toolCount: 7 }), 'connected (7 tools)')
  assert.equal(
    describeServerStatus({ state: 'waiting-credentials', lastError: 'env.TENCENTCLOUD_SECRET_ID: credential is not configured' }),
    'waiting for credentials',
  )
  assert.match(describeServerStatus({ state: 'waiting-credentials', lastError: 'other problem' }), /other problem/)
  assert.match(
    describeServerStatus({ state: 'reconnecting', attempt: 2, maxAttempts: 10, nextRetryAtMs: 1, lastError: 'down' }),
    /reconnecting \(attempt 2\/10\): down/,
  )
})

test('registers enabled servers, skips failures, and disposes registrations', () => {
  const calls = []
  const disposed = []
  const manager = {
    register(name, entry) {
      calls.push({ name, entry })
      if (name === 'tencent_tat') throw new Error('name already exists')
      return () => disposed.push(name)
    },
  }
  const settings = baseConfig()
  const definitions = [
    { service: 'cvm', serverName: 'tencent_cvm', enabled: true, skipReason: null, command: '/bin/uvx', args: ['a'], env: { A: '1' } },
    { service: 'tat', serverName: 'tencent_tat', enabled: true, skipReason: null, command: '/bin/uvx', args: ['b'], env: { B: '2' } },
    { service: 'lighthouse', serverName: 'tencent_lighthouse', enabled: false, skipReason: null, command: '/bin/npx', args: ['c'], env: {} },
    { service: 'cos', serverName: 'tencent_cos', enabled: true, skipReason: 'config.cosBucket must be set before enabling COS', command: null, args: [], env: {} },
  ]
  const result = registerOfficialServers(manager, definitions, settings)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], {
    name: 'tencent_cvm',
    entry: {
      transport: 'stdio',
      command: '/bin/uvx',
      args: ['a'],
      env: { A: '1' },
      toolLoading: 'on-demand',
      startupTimeoutMs: 300000,
    },
  })
  assert.deepEqual(result.registered.map((item) => item.serverName), ['tencent_cvm'])
  assert.equal(result.skipped.length, 2)
  assert.match(result.skipped[0].reason, /name already exists/)
  assert.equal(result.skipped[0].code, 'registrationFailed')
  assert.match(result.skipped[1].reason, /cosBucket/)
  result.dispose()
  assert.deepEqual(disposed, ['tencent_cvm'])
})
