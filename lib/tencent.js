import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STS_CREDENTIAL_REFS } from './sts.js'

/** Credential reference names follow the DSH loader template grammar. */
export const CREDENTIAL_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
/** Tencent Cloud AssumeRole RoleSessionName grammar (2–128 characters). */
export const ROLE_SESSION_NAME_PATTERN = /^[\w+=,.@_-]{2,128}$/
/** Absolute path to the compatibility hook for pinned Python MCP servers. */
export const PYTHON_STS_SHIM_DIR = fileURLToPath(new URL('./python-sts/', import.meta.url))

export const DEFAULT_CONFIG = {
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
  uvxPath: 'uvx',
  npxPath: 'npx',
  startupTimeoutMs: 300000, // Cold uvx/npx dependency downloads can take several minutes.
  announceToAgent: true,
  stsRoleArn: '',
  stsRoleSessionName: 'dsh-tencentcloud-mcp',
  stsDurationSeconds: 3600,
  stsRefreshBeforeSeconds: 300,
}

/** Services built by this plugin, in registration order. */
export const SERVICE_KEYS = ['cvm', 'tat', 'lighthouse', 'cos', 'as']

/**
 * Official MCP packages pinned to the versions this release was tested with.
 * Update these together with the tool-count notes and CHANGELOG.
 */
export const OFFICIAL_PACKAGES = {
  cvm: 'mcp-server-cvm==0.1.12',
  tat: 'mcp-server-tat==0.1.5',
  as: 'mcp-server-as==0.1.1',
  lighthouse: 'lighthouse-mcp-server@1.0.0',
  cos: 'cos-mcp@1.1.1',
}

/**
 * Normalize and validate the plugin config. The Config schema supplies defaults;
 * this defensive pass also protects direct callers and unit tests.
 * @param {Record<string, unknown>} raw - row config from the composition.
 * @returns {typeof DEFAULT_CONFIG} validated config.
 */
export function validateConfig(raw = {}) {
  const config = { ...DEFAULT_CONFIG, ...raw }
  const strings = [
    'region', 'cosBucket', 'cosDatasetName', 'cosRegion',
    'secretIdRef', 'secretKeyRef', 'uvxPath', 'npxPath',
    'stsRoleArn', 'stsRoleSessionName',
  ]
  for (const key of strings) {
    if (typeof config[key] !== 'string') throw new Error(`tencentcloud-mcp: config.${key} must be a string`)
    config[key] = config[key].trim()
  }
  if (config.region === '') throw new Error('tencentcloud-mcp: config.region must not be empty')
  if (!CREDENTIAL_REF_PATTERN.test(config.secretIdRef)) {
    throw new Error('tencentcloud-mcp: config.secretIdRef must match [A-Za-z_][A-Za-z0-9_]*')
  }
  if (!CREDENTIAL_REF_PATTERN.test(config.secretKeyRef)) {
    throw new Error('tencentcloud-mcp: config.secretKeyRef must match [A-Za-z_][A-Za-z0-9_]*')
  }
  if (config.stsRoleArn.length > 2048) {
    throw new Error('tencentcloud-mcp: config.stsRoleArn is too long')
  }
  if (!ROLE_SESSION_NAME_PATTERN.test(config.stsRoleSessionName)) {
    throw new Error('tencentcloud-mcp: config.stsRoleSessionName must be 2-128 characters matching [\\w+=,.@_-]')
  }
  if (!Number.isInteger(config.stsDurationSeconds) || config.stsDurationSeconds < 900 || config.stsDurationSeconds > 43200) {
    throw new Error('tencentcloud-mcp: config.stsDurationSeconds must be an integer between 900 and 43200')
  }
  if (!Number.isInteger(config.stsRefreshBeforeSeconds)
    || config.stsRefreshBeforeSeconds < 30
    || config.stsRefreshBeforeSeconds >= config.stsDurationSeconds) {
    throw new Error('tencentcloud-mcp: config.stsRefreshBeforeSeconds must be an integer of at least 30 and less than stsDurationSeconds')
  }
  if (config.toolLoading !== 'on-demand' && config.toolLoading !== 'eager') {
    throw new Error('tencentcloud-mcp: config.toolLoading must be "on-demand" or "eager"')
  }
  if (!Number.isFinite(config.startupTimeoutMs) || config.startupTimeoutMs < 1000 || config.startupTimeoutMs > 600000) {
    throw new Error('tencentcloud-mcp: config.startupTimeoutMs must be a number between 1000 and 600000')
  }
  for (const key of ['enableCvm', 'enableTat', 'enableLighthouse', 'enableCos', 'enableAs', 'announceToAgent']) {
    if (typeof config[key] !== 'boolean') throw new Error(`tencentcloud-mcp: config.${key} must be a boolean`)
  }
  if ((config.enableCvm || config.enableTat || config.enableAs) && config.uvxPath === '') {
    throw new Error('tencentcloud-mcp: config.uvxPath must not be empty while CVM, TAT, or AS is enabled')
  }
  if ((config.enableLighthouse || config.enableCos) && config.npxPath === '') {
    throw new Error('tencentcloud-mcp: config.npxPath must not be empty while Lighthouse or COS is enabled')
  }
  return config
}

/**
 * Resolve an executable name or path without relying on a shell.
 * @param {string} command - configured command name or absolute/relative path.
 * @param {{ path?: string, homedir?: string, execPath?: string, platform?: string, pathExt?: string }} [options] - search inputs.
 * @returns {string | null} absolute executable path, or null when not found.
 */
export function resolveExecutable(command, options = {}) {
  if (typeof command !== 'string') return null
  const name = command.trim()
  if (name === '') return null
  const check = (candidate) => {
    try {
      if (!statSync(candidate).isFile()) return null
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      return null
    }
  }
  const platform = options.platform ?? process.platform
  // Windows commands are usually installed with an extension (uvx.exe,
  // npx.cmd). Resolve candidates through PATHEXT so callers do not need to
  // hard-code the suffix in their configuration.
  const candidateNames = (candidate) => {
    if (platform !== 'win32' || extname(candidate) !== '') return [candidate]
    const extensions = (options.pathExt ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
      .split(';')
      .map((extension) => extension.trim().toLowerCase())
      .filter((extension) => extension.startsWith('.'))
    return [...new Set(extensions.map((extension) => `${candidate}${extension}`)), candidate]
  }
  if (isAbsolute(name) || name.includes('/') || name.includes('\\')) {
    for (const candidate of candidateNames(name)) {
      const found = check(candidate)
      if (found !== null) return found
    }
    return null
  }
  const dirs = []
  const envPath = options.path ?? process.env.PATH ?? ''
  dirs.push(...envPath.split(delimiter).filter(Boolean))
  const home = options.homedir ?? homedir()
  dirs.push(
    join(home, '.local', 'bin'),
    join(home, '.cargo', 'bin'),
    join(home, '.local', 'share', 'pnpm'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  )
  if (options.execPath) dirs.push(dirname(options.execPath))
  const seen = new Set()
  for (const dir of dirs) {
    if (seen.has(dir)) continue
    seen.add(dir)
    for (const candidate of candidateNames(name)) {
      const found = check(join(dir, candidate))
      if (found !== null) return found
    }
  }
  return null
}

/** Build the DSH credential template token for one reference. */
export function credentialToken(ref) {
  return `\${credential:${ref}}`
}

/** Effective credential references for the selected authentication mode. */
export function credentialRefsFor(config) {
  if (config.stsRoleArn !== '') return STS_CREDENTIAL_REFS
  return { secretId: config.secretIdRef, secretKey: config.secretKeyRef, token: null }
}

/** Shared Tencent Cloud SDK environment for AKSK- and region-based servers. */
function sdkEnv(config) {
  const refs = credentialRefsFor(config)
  return {
    TENCENTCLOUD_SECRET_ID: credentialToken(refs.secretId),
    TENCENTCLOUD_SECRET_KEY: credentialToken(refs.secretKey),
    TENCENTCLOUD_REGION: config.region,
    ...(refs.token === null ? {} : { TENCENTCLOUD_TOKEN: credentialToken(refs.token) }),
  }
}

/** Python servers need the bundled token-forwarding hook for STS sessions. */
function pythonSdkEnv(config) {
  const env = sdkEnv(config)
  if (credentialRefsFor(config).token !== null) env.PYTHONPATH = PYTHON_STS_SHIM_DIR
  return env
}

/**
 * Build one registration definition per supported official MCP server.
 * Disabled services and services missing their command/required option carry
 * an `enabled` flag and/or `skipReason` rather than throwing.
 * @param {typeof DEFAULT_CONFIG} config - validated config.
 * @param {{ path?: string, homedir?: string, execPath?: string }} [env] - resolver inputs.
 * @returns {Array<object>} service definitions.
 */
export function buildServerDefinitions(config, env = {}) {
  const resolve = (command) => resolveExecutable(command, env)
  const definitions = []

  const add = (definition) => {
    const enabled = Boolean(definition.enabled)
    const command = enabled ? resolve(definition.commandName) : null
    let skipReason = null
    let skipCode = null
    let skipDetail = null
    if (enabled && command === null) {
      skipReason = `executable "${definition.commandName}" was not found on PATH or in common install directories`
      skipCode = 'missingExecutable'
      skipDetail = definition.commandName
    }
    if (enabled && typeof definition.extraSkipReason === 'string' && definition.extraSkipReason !== '') {
      skipReason = definition.extraSkipReason
      skipCode = definition.extraSkipCode ?? 'cosBucketMissing'
      skipDetail = null
    }
    definitions.push({
      service: definition.service,
      serverName: definition.serverName,
      enabled,
      commandName: definition.commandName,
      command,
      args: definition.args,
      env: definition.env,
      skipReason,
      skipCode,
      skipDetail,
    })
  }

  add({
    service: 'cvm',
    serverName: 'tencent_cvm',
    enabled: config.enableCvm,
    commandName: config.uvxPath,
    args: ['--with', 'mcp<2', OFFICIAL_PACKAGES.cvm],
    env: pythonSdkEnv(config),
  })

  add({
    service: 'tat',
    serverName: 'tencent_tat',
    enabled: config.enableTat,
    commandName: config.uvxPath,
    args: ['--with', 'mcp<2', OFFICIAL_PACKAGES.tat],
    env: pythonSdkEnv(config),
  })

  add({
    service: 'lighthouse',
    serverName: 'tencent_lighthouse',
    enabled: config.enableLighthouse,
    commandName: config.npxPath,
    args: ['-y', OFFICIAL_PACKAGES.lighthouse],
    env: sdkEnv(config),
  })

  const cosRegion = config.cosRegion === '' ? config.region : config.cosRegion
  const cosRefs = credentialRefsFor(config)
  const cosEnv = {
    Region: cosRegion,
    Bucket: config.cosBucket,
    SecretId: credentialToken(cosRefs.secretId),
    SecretKey: credentialToken(cosRefs.secretKey),
  }
  if (config.cosDatasetName !== '') cosEnv.DatasetName = config.cosDatasetName
  const cosSkipReason = config.enableCos && config.stsRoleArn !== ''
    ? 'STS temporary credentials are not supported by the pinned cos-mcp@1.1.1; disable COS in STS mode or use static credentials in a separate profile'
    : config.enableCos && config.cosBucket === ''
      ? 'config.cosBucket must be set before enabling COS'
      : null
  const cosSkipCode = config.enableCos && config.stsRoleArn !== ''
    ? 'stsUnsupported'
    : 'cosBucketMissing'
  add({
    service: 'cos',
    serverName: 'tencent_cos',
    enabled: config.enableCos,
    commandName: config.npxPath,
    // cos-mcp reads Region/Bucket/SecretId/SecretKey/DatasetName from the
    // environment; passing them there keeps secrets out of the process argv.
    args: ['-y', OFFICIAL_PACKAGES.cos],
    env: cosEnv,
    extraSkipReason: cosSkipReason,
    extraSkipCode: cosSkipCode,
  })

  add({
    service: 'as',
    serverName: 'tencent_as',
    enabled: config.enableAs,
    commandName: config.uvxPath,
    args: ['--with', 'mcp<2', OFFICIAL_PACKAGES.as],
    env: pythonSdkEnv(config),
  })

  return definitions
}

/**
 * Register enabled official servers with the DSH MCP manager. Registration
 * failures are collected per service so one bad entry does not hide the rest.
 * @param {{ register: (name: string, entry: object) => () => void }} mcpManager - DSH MCP manager.
 * @param {Array<object>} definitions - output of buildServerDefinitions.
 * @param {typeof DEFAULT_CONFIG} settings - validated config.
 * @returns {{ registered: Array<object>, skipped: Array<object>, dispose: () => void }}
 */
export function registerOfficialServers(mcpManager, definitions, settings) {
  const registered = []
  const skipped = []
  const disposers = []
  for (const definition of definitions) {
    if (!definition.enabled) continue
    if (definition.skipReason !== null) {
      skipped.push({
        service: definition.service,
        serverName: definition.serverName,
        reason: definition.skipReason,
        code: definition.skipCode ?? null,
        detail: definition.skipDetail ?? null,
      })
      continue
    }
    try {
      const dispose = mcpManager.register(definition.serverName, {
        transport: 'stdio',
        command: definition.command,
        args: definition.args,
        env: definition.env,
        toolLoading: settings.toolLoading,
        startupTimeoutMs: settings.startupTimeoutMs,
      })
      registered.push({
        service: definition.service,
        serverName: definition.serverName,
        command: definition.command,
      })
      disposers.push(dispose)
    } catch (error) {
      skipped.push({
        service: definition.service,
        serverName: definition.serverName,
        reason: `registration failed: ${error instanceof Error ? error.message : String(error)}`,
        code: 'registrationFailed',
        detail: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return {
    registered,
    skipped,
    dispose() {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Disposal is best effort; the manager owns the child lifecycle.
        }
      }
    },
  }
}

/** Collapse whitespace and bound a diagnostic string for status output. */
function shortError(value, max = 200) {
  if (value === undefined || value === null) return ''
  const text = String(value).replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return `${text.slice(0, max - 1)}…`
}

/** Human-readable description of one managed MCP server status. */
export function describeServerStatus(status) {
  if (status === undefined || status === null) return 'no status reported yet'
  switch (status.state) {
    case 'connected':
      return `connected (${status.toolCount} tools)`
    case 'waiting-credentials': {
      const detail = shortError(status.lastError)
      return detail === '' || /is not configured/i.test(detail)
        ? 'waiting for credentials'
        : `waiting for credentials (${detail})`
    }
    case 'waiting-authorization':
      return `waiting for authorization (${status.reason}: ${shortError(status.lastError)})`
    case 'connecting':
      return `connecting (attempt ${status.attempt})`
    case 'reconnecting':
      return `reconnecting (attempt ${status.attempt}/${status.maxAttempts}): ${shortError(status.lastError)}`
    case 'disabled':
      return 'disabled'
    case 'closed':
      return status.result?.cleanupError
        ? `closed (cleanup error: ${shortError(status.result.cleanupError)})`
        : 'closed'
    case 'failed':
      if (status.reason === 'cleanup') {
        const result = status.result ?? {}
        return `failed (cleanup, closeConfirmed=${String(result.closeConfirmed)})${result.cleanupError ? `: ${shortError(result.cleanupError)}` : ''}`
      }
      return `failed (${status.reason})${status.lastError ? `: ${shortError(status.lastError)}` : ''}`
    default:
      return JSON.stringify(status)
  }
}

/**
 * Collect the status snapshot shared by the tencentcloud_status tool and the
 * Web UI status route. Secret values are never included.
 * @param {object} input - settings, registrations, MCP manager, credentials service, and optional STS snapshot.
 * @returns {Promise<object>} structured status safe for the browser.
 */
export async function collectStatus({ settings, registered, skipped, mcpManager, credentials, sts }) {
  const credentialView = {}
  for (const [field, ref] of [
    ['secretId', settings.secretIdRef],
    ['secretKey', settings.secretKeyRef],
  ]) {
    try {
      const info = await credentials.describe(ref)
      credentialView[field] = {
        ref,
        configured: Boolean(info?.configured),
        ...(info?.source ? { source: info.source } : {}),
        ...(info?.writable === false ? { writable: false } : {}),
      }
    } catch (error) {
      credentialView[field] = {
        ref,
        configured: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const live = mcpManager.list()
  const servers = registered.map((entry) => {
    const view = live.find((item) => item.name === entry.serverName)
    const status = view?.status
    const result = {
      service: entry.service,
      serverName: entry.serverName,
      state: status?.state ?? 'unknown',
      summary: describeServerStatus(status),
    }
    if (status?.state === 'connected' && Number.isFinite(status.toolCount)) result.toolCount = status.toolCount
    if (Number.isFinite(status?.attempt)) result.attempt = status.attempt
    if (Number.isFinite(status?.maxAttempts)) result.maxAttempts = status.maxAttempts
    const detail = status?.lastError ?? status?.result?.cleanupError
    if (detail) {
      const short = shortError(detail)
      if (!(status?.state === 'waiting-credentials' && /is not configured/i.test(short))) {
        result.detail = short
      }
    }
    return result
  })

  return {
    region: settings.region,
    toolLoading: settings.toolLoading,
    credentials: credentialView,
    servers,
    skipped: skipped.map((entry) => ({
      service: entry.service,
      serverName: entry.serverName,
      reason: entry.reason,
      ...(typeof entry.code === 'string' ? { code: entry.code } : {}),
      ...(typeof entry.detail === 'string' && entry.detail !== ''
        ? { detail: shortError(entry.detail) }
        : {}),
    })),
    ...(sts === undefined ? {} : { sts }),
  }
}

/** Human-readable, non-secret description of the STS broker state. */
export function describeStsStatus(sts) {
  const states = {
    idle: 'not started',
    'waiting-credentials': 'waiting for bootstrap credentials',
    requesting: 'requesting temporary credentials',
    active: 'active',
    error: 'refresh failed',
  }
  const state = states[sts.state] ?? String(sts.state ?? 'unknown')
  const expiry = Number.isFinite(sts.expiresAt) ? `, expires ${new Date(sts.expiresAt).toISOString()}` : ''
  const error = typeof sts.lastError === 'string' && sts.lastError !== ''
    ? ` (${shortError(sts.lastError)})`
    : ''
  return `${state}${error}${expiry}`
}

/**
 * Render the text returned by the tencentcloud_status tool from a status snapshot.
 * @param {object} status - output of collectStatus.
 * @returns {string} bounded status text with no secret values.
 */
export function formatStatus(status) {
  const lines = []
  lines.push('Tencent Cloud official MCP')
  lines.push(`- Region: ${status.region}`)
  lines.push(`- Tool loading: ${status.toolLoading}`)
  const stsEnabled = status.sts?.enabled === true
  if (stsEnabled) {
    lines.push('- Credential mode: STS AssumeRole (short-lived role credentials)')
    lines.push(`- STS role: ${status.sts.roleArn}`)
    lines.push(`- STS credentials: ${describeStsStatus(status.sts)}`)
  }

  const id = status.credentials.secretId ?? { configured: false }
  const key = status.credentials.secretKey ?? { configured: false }
  const describeCredential = (label, info) => {
    const suffix = info.ref ? ` (${info.ref})` : ''
    if (info.error) return `${label}${suffix}: unavailable (${shortError(info.error)})`
    if (!info.configured) return `${label}${suffix}: not configured`
    return `${label}${suffix}: configured${info.source ? ` (source: ${info.source})` : ''}`
  }
  lines.push(`- ${describeCredential(stsEnabled ? 'Bootstrap SecretId ref' : 'SecretId ref', id)}`)
  lines.push(`- ${describeCredential(stsEnabled ? 'Bootstrap SecretKey ref' : 'SecretKey ref', key)}`)
  if (!id.configured || !key.configured) {
    lines.push(stsEnabled
      ? '- Save both bootstrap refs from a dedicated least-privilege CAM user that can only call sts:AssumeRole; do not use root-account keys. The plugin exchanges them for short-lived role credentials.'
      : '- Save both refs in the DSH credential store (for example under `refs:` in ~/.dsh/.credentials.yaml) or export them before starting DSH; the servers connect when both become available.')
  }

  lines.push('- Enabled servers:')
  if (status.servers.length === 0) {
    lines.push('  (none registered)')
  } else {
    for (const entry of status.servers) {
      lines.push(`  - ${entry.service} (${entry.serverName}): ${entry.summary}`)
    }
  }

  if (status.skipped.length > 0) {
    lines.push('- Skipped services:')
    for (const entry of status.skipped) {
      lines.push(`  - ${entry.service} (${entry.serverName}): ${entry.reason}`)
    }
  }

  if (status.servers.length > 0) {
    lines.push('- Official tools appear under each server\'s mcp__<serverName>__* namespace (for example mcp__tencent_cvm__DescribeInstances).')
    if (status.toolLoading === 'on-demand') {
      lines.push('  In on-demand mode, first load the needed tools with mcp__<serverName>__load_tools({ "tools": ["ToolName"] }), then call the loaded tools.')
    }
    lines.push('  Cloud write operations (create, delete, stop, firewall changes) are real and may bill your account; confirm with the user first.')
  }
  return lines.join('\n')
}

/**
 * JSON response for the authenticated Web UI status route.
 * @param {object} status - output of collectStatus.
 * @returns {Response} Fetch response with no-store caching.
 */
export function createStatusResponse(status) {
  return new Response(JSON.stringify(status), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  })
}

/** System-prompt guidance shown while tencentcloud_status is available. */
export const GUIDANCE = 'Tencent Cloud official MCP is available through dsh-tencentcloud-mcp. Official Tencent Cloud MCP servers appear as mcp__tencent_cvm__*, mcp__tencent_tat__*, mcp__tencent_lighthouse__*, mcp__tencent_cos__*, and mcp__tencent_as__* depending on configuration and credentials. In on-demand tool-loading mode the system prompt lists each server\'s tools; load the needed tools with mcp__<serverName>__load_tools({ "tools": ["ToolName"] }) before calling them. Call tencentcloud_status to check credential mode, STS refresh state, connection state, and skipped-service reasons. The DSH Web UI also shows the same status in the left-sidebar Tencent Cloud panel. Never print or ask the user to paste SecretId/SecretKey/token into chat; credentials come from the DSH credential store. When stsRoleArn is configured, the plugin exchanges a bootstrap identity for short-lived role credentials; root-account keys are never recommended. Creating, deleting, stopping, or reconfiguring cloud resources is a real, possibly billable operation: confirm with the user before destructive actions.'
