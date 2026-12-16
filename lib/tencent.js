import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, extname, isAbsolute, join } from 'node:path'

/** Credential reference names follow the DSH loader template grammar. */
export const CREDENTIAL_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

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
  startupTimeoutMs: 90000,
  announceToAgent: true,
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

/** Shared Tencent Cloud SDK environment for AKSK- and region-based servers. */
function sdkEnv(config) {
  return {
    TENCENTCLOUD_SECRET_ID: credentialToken(config.secretIdRef),
    TENCENTCLOUD_SECRET_KEY: credentialToken(config.secretKeyRef),
    TENCENTCLOUD_REGION: config.region,
  }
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
      skipCode = 'cosBucketMissing'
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
    env: sdkEnv(config),
  })

  add({
    service: 'tat',
    serverName: 'tencent_tat',
    enabled: config.enableTat,
    commandName: config.uvxPath,
    args: ['--with', 'mcp<2', OFFICIAL_PACKAGES.tat],
    env: sdkEnv(config),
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
  const cosEnv = {
    Region: cosRegion,
    Bucket: config.cosBucket,
    SecretId: credentialToken(config.secretIdRef),
    SecretKey: credentialToken(config.secretKeyRef),
  }
  if (config.cosDatasetName !== '') cosEnv.DatasetName = config.cosDatasetName
  add({
    service: 'cos',
    serverName: 'tencent_cos',
    enabled: config.enableCos,
    commandName: config.npxPath,
    // cos-mcp reads Region/Bucket/SecretId/SecretKey/DatasetName from the
    // environment; passing them there keeps secrets out of the process argv.
    args: ['-y', OFFICIAL_PACKAGES.cos],
    env: cosEnv,
    extraSkipReason: config.enableCos && config.cosBucket === ''
      ? 'config.cosBucket must be set before enabling COS'
      : null,
  })

  add({
    service: 'as',
    serverName: 'tencent_as',
    enabled: config.enableAs,
    commandName: config.uvxPath,
    args: ['--with', 'mcp<2', OFFICIAL_PACKAGES.as],
    env: sdkEnv(config),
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
 * @param {object} input - settings, registrations, MCP manager, and credentials service.
 * @returns {Promise<object>} structured status safe for the browser.
 */
export async function collectStatus({ settings, registered, skipped, mcpManager, credentials }) {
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
  }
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

  const id = status.credentials.secretId ?? { configured: false }
  const key = status.credentials.secretKey ?? { configured: false }
  const describeCredential = (label, info) => {
    const suffix = info.ref ? ` (${info.ref})` : ''
    if (info.error) return `${label}${suffix}: unavailable (${shortError(info.error)})`
    if (!info.configured) return `${label}${suffix}: not configured`
    return `${label}${suffix}: configured${info.source ? ` (source: ${info.source})` : ''}`
  }
  lines.push(`- ${describeCredential('SecretId ref', id)}`)
  lines.push(`- ${describeCredential('SecretKey ref', key)}`)
  if (!id.configured || !key.configured) {
    lines.push('- Save both refs in the DSH credential store (for example under `refs:` in ~/.dsh/.credentials.yaml) or export them before starting DSH; the servers connect when both become available.')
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
export const GUIDANCE = 'Tencent Cloud official MCP is available through dsh-tencentcloud-mcp. Official Tencent Cloud MCP servers appear as mcp__tencent_cvm__*, mcp__tencent_tat__*, mcp__tencent_lighthouse__*, mcp__tencent_cos__*, and mcp__tencent_as__* depending on configuration and credentials. In on-demand tool-loading mode the system prompt lists each server\'s tools; load the needed tools with mcp__<serverName>__load_tools({ "tools": ["ToolName"] }) before calling them. Call tencentcloud_status to check credential availability, connection state, and skipped-service reasons. The DSH Web UI also shows the same status in the left-sidebar Tencent Cloud panel. Never print or ask the user to paste SecretId/SecretKey into chat; credentials come from the DSH credential store. Creating, deleting, stopping, or reconfiguring cloud resources is a real, possibly billable operation: confirm with the user before destructive actions.'
