import { createHash, createHmac } from 'node:crypto'

/** Tencent Cloud STS endpoint used for AssumeRole. Kept fixed so credentials only go to Tencent Cloud. */
export const STS_HOST = 'sts.tencentcloudapi.com'
export const STS_ENDPOINT = `https://${STS_HOST}/`
export const STS_VERSION = '2018-08-13'
export const STS_REQUEST_TIMEOUT_MS = 15_000
export const STS_REFRESH_RETRY_MS = 30_000

/**
 * Short-lived credentials minted by this plugin. They are separate from the
 * long-lived bootstrap references in config so refreshing never overwrites
 * user-managed credentials.
 */
export const STS_CREDENTIAL_REFS = Object.freeze({
  secretId: 'TENCENTCLOUD_MCP_STS_TMP_SECRET_ID',
  secretKey: 'TENCENTCLOUD_MCP_STS_TMP_SECRET_KEY',
  token: 'TENCENTCLOUD_MCP_STS_TOKEN',
})

export class AssumeRoleError extends Error {
  constructor(message) {
    super(message)
    this.name = 'AssumeRoleError'
  }
}

function shortMessage(value, max = 300) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

function hmacSha256(key, value, encoding) {
  const hmac = createHmac('sha256', key).update(value)
  return encoding === 'hex' ? hmac.digest('hex') : hmac.digest()
}

/**
 * Build the signed Tencent Cloud API 3.0 (TC3-HMAC-SHA256) AssumeRole request.
 * Only the content-type and host headers are signed, matching the official
 * tencentcloud-sdk-nodejs signer. The returned headers contain the derived
 * signature, never the long-lived SecretKey.
 */
export function buildAssumeRoleRequest({
  secretId,
  secretKey,
  roleArn,
  roleSessionName,
  durationSeconds,
  region,
  timestamp,
}) {
  const contentType = 'application/json; charset=utf-8'
  const payload = JSON.stringify({ RoleArn: roleArn, RoleSessionName: roleSessionName, DurationSeconds: durationSeconds })
  const payloadHash = sha256Hex(payload)
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
  const signedHeaders = 'content-type;host'
  const canonicalRequest = [
    'POST',
    '/',
    '',
    `content-type:${contentType}\nhost:${STS_HOST}\n`,
    signedHeaders,
    payloadHash,
  ].join('\n')
  const credentialScope = `${date}/sts/tc3_request`
  const stringToSign = [
    'TC3-HMAC-SHA256',
    String(timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n')
  const secretDate = hmacSha256(`TC3${secretKey}`, date)
  const secretService = hmacSha256(secretDate, 'sts')
  const signingKey = hmacSha256(secretService, 'tc3_request')
  const signature = hmacSha256(signingKey, stringToSign, 'hex')

  return {
    url: STS_ENDPOINT,
    headers: {
      'Content-Type': contentType,
      Authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      'X-TC-Action': 'AssumeRole',
      'X-TC-Version': STS_VERSION,
      'X-TC-Timestamp': String(timestamp),
      'X-TC-Region': region,
    },
    body: payload,
  }
}

/** Validate an AssumeRole response and return only the fields needed by the plugin. */
export function parseAssumeRoleResponse(payload, nowMs = Date.now()) {
  const response = payload && typeof payload === 'object' ? payload.Response : undefined
  if (response === null || typeof response !== 'object') {
    throw new AssumeRoleError('Tencent Cloud AssumeRole returned an invalid response')
  }
  if (response.Error && typeof response.Error === 'object') {
    const code = shortMessage(response.Error.Code || 'UnknownError', 100)
    const message = shortMessage(response.Error.Message || 'no error message', 220)
    throw new AssumeRoleError(`Tencent Cloud AssumeRole failed: ${code}: ${message}`)
  }
  const credentials = response.Credentials
  if (credentials === null || typeof credentials !== 'object'
    || typeof credentials.TmpSecretId !== 'string' || credentials.TmpSecretId.trim() === ''
    || typeof credentials.TmpSecretKey !== 'string' || credentials.TmpSecretKey.trim() === ''
    || typeof credentials.Token !== 'string' || credentials.Token.trim() === '') {
    throw new AssumeRoleError('Tencent Cloud AssumeRole returned incomplete credentials')
  }
  let expiresAt = Number(response.ExpiredTime) * 1000
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) expiresAt = Date.parse(response.Expiration)
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) {
    throw new AssumeRoleError('Tencent Cloud AssumeRole returned expired or invalid credentials')
  }
  return {
    secretId: credentials.TmpSecretId,
    secretKey: credentials.TmpSecretKey,
    token: credentials.Token,
    expiresAt,
  }
}

/**
 * Call Tencent Cloud STS AssumeRole and return validated temporary credentials.
 * This function never logs its inputs or response credentials. Errors contain
 * only a bounded API code/message or a generic network diagnosis.
 */
export async function assumeRole({
  secretId,
  secretKey,
  roleArn,
  roleSessionName,
  durationSeconds,
  region,
  now = Date.now,
  fetchImpl = globalThis.fetch,
  signal,
}) {
  if (typeof fetchImpl !== 'function') throw new AssumeRoleError('Fetch API is unavailable for STS requests')
  const request = buildAssumeRoleRequest({
    secretId,
    secretKey,
    roleArn,
    roleSessionName,
    durationSeconds,
    region,
    timestamp: Math.floor(now() / 1000),
  })
  const timeout = AbortSignal.timeout(STS_REQUEST_TIMEOUT_MS)
  const requestSignal = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  let response
  try {
    response = await fetchImpl(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: requestSignal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    const name = error instanceof Error ? error.name : ''
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new AssumeRoleError('Tencent Cloud AssumeRole request timed out')
    }
    throw new AssumeRoleError(`Tencent Cloud AssumeRole network error: ${shortMessage(error instanceof Error ? error.message : error, 180)}`)
  }
  if (response === null || typeof response !== 'object') {
    throw new AssumeRoleError('Tencent Cloud AssumeRole returned an invalid response')
  }
  if (response.ok === false || (Number.isFinite(response.status) && (response.status < 200 || response.status >= 300))) {
    throw new AssumeRoleError(`Tencent Cloud AssumeRole request failed (HTTP ${response.status})`)
  }
  const text = await response.text()
  if (typeof text !== 'string' || text.length > 1_000_000) {
    throw new AssumeRoleError('Tencent Cloud AssumeRole returned an invalid response')
  }
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    throw new AssumeRoleError('Tencent Cloud AssumeRole returned invalid JSON')
  }
  return parseAssumeRoleResponse(payload, now())
}

/**
 * Ephemeral-credential broker: exchanges configured bootstrap credentials via
 * STS AssumeRole and keeps DSH credential references updated for MCP clients.
 * Temporary secrets live only in the DSH credential store (as templates for the
 * official servers) and in this object's in-flight result. They are never put
 * in plugin config, status snapshots, or logs.
 */
export class StsCredentialManager {
  constructor({
    credentials,
    settings,
    now = Date.now,
    fetchImpl = globalThis.fetch,
    setTimer = globalThis.setTimeout.bind(globalThis),
    clearTimer = globalThis.clearTimeout.bind(globalThis),
  }) {
    if (credentials === undefined || credentials === null) throw new TypeError('STS credential manager requires DSH credentials')
    this.credentials = credentials
    this.settings = settings
    this.now = now
    this.fetchImpl = fetchImpl
    this.setTimer = setTimer
    this.clearTimer = clearTimer
    this.state = 'idle'
    this.expiresAt = undefined
    this.lastRefreshAt = undefined
    this.lastError = undefined
    this.inflight = null
    this.timer = undefined
    this.controller = undefined
    this.disposed = false
    this.queued = false
    this.staleCleared = false
    this.hasDerived = false
  }

  /** Safe-to-render state for the status tool and Web UI. Never includes secret values. */
  snapshot() {
    return {
      enabled: true,
      state: this.state,
      roleArn: this.settings.stsRoleArn,
      roleSessionName: this.settings.stsRoleSessionName,
      durationSeconds: this.settings.stsDurationSeconds,
      refreshBeforeSeconds: this.settings.stsRefreshBeforeSeconds,
      ...(Number.isFinite(this.expiresAt) ? { expiresAt: this.expiresAt } : {}),
      ...(Number.isFinite(this.lastRefreshAt) ? { lastRefreshAt: this.lastRefreshAt } : {}),
      ...(this.lastError === undefined ? {} : { lastError: this.lastError }),
    }
  }

  start() {
    return this.request()
  }

  notifyBaseCredentialsChanged() {
    if (this.disposed) return
    this.queued = true
    if (this.inflight !== null) return
    this.cancelTimer()
    void this.request()
  }

  dispose() {
    this.disposed = true
    this.cancelTimer()
    this.controller?.abort()
  }

  request() {
    if (this.disposed) return Promise.resolve()
    if (this.inflight !== null) {
      this.queued = true
      return this.inflight
    }
    this.inflight = (async () => {
      try {
        do {
          this.queued = false
          await this.refreshOnce()
        } while (this.queued && !this.disposed)
      } finally {
        this.inflight = null
      }
    })()
    return this.inflight
  }

  cancelTimer() {
    if (this.timer !== undefined) {
      this.clearTimer(this.timer)
      this.timer = undefined
    }
  }

  schedule(delayMs) {
    this.cancelTimer()
    if (this.disposed) return
    this.timer = this.setTimer(() => {
      this.timer = undefined
      if (!this.disposed) void this.request()
    }, Math.max(0, delayMs))
  }

  async unsetDerived() {
    for (const ref of Object.values(STS_CREDENTIAL_REFS)) await this.credentials.unset(ref)
    this.hasDerived = false
  }

  async refreshOnce() {
    this.cancelTimer()
    if (this.disposed) return
    try {
      // Remove credentials left by an earlier activation before deciding
      // whether a new exchange is possible. This prevents stale tokens from
      // serving requests after the plugin is switched back to static auth.
      if (!this.staleCleared) {
        this.staleCleared = true
        await this.unsetDerived()
      }
      const [idResult, keyResult] = await Promise.all([
        this.credentials.resolve(this.settings.secretIdRef),
        this.credentials.resolve(this.settings.secretKeyRef),
      ])
      if (this.disposed) return
      const secretId = typeof idResult?.value === 'string' ? idResult.value.trim() : ''
      const secretKey = typeof keyResult?.value === 'string' ? keyResult.value.trim() : ''
      if (secretId === '' || secretKey === '') {
        if (this.hasDerived) await this.unsetDerived()
        this.state = 'waiting-credentials'
        this.expiresAt = undefined
        this.lastRefreshAt = undefined
        this.lastError = undefined
        return
      }

      this.state = 'requesting'
      const controller = new AbortController()
      this.controller = controller
      let minted
      try {
        minted = await assumeRole({
          secretId,
          secretKey,
          roleArn: this.settings.stsRoleArn,
          roleSessionName: this.settings.stsRoleSessionName,
          durationSeconds: this.settings.stsDurationSeconds,
          region: this.settings.region,
          now: this.now,
          fetchImpl: this.fetchImpl,
          signal: controller.signal,
        })
      } finally {
        if (this.controller === controller) this.controller = undefined
      }
      if (this.disposed) return

      // Remove the old triple first, then publish the new triple. DSH reacts
      // to each reference update; missing references only yield a controlled
      // "waiting for credentials" state, unlike mixing old and new values.
      if (this.hasDerived) await this.unsetDerived()
      try {
        for (const [field, value] of [
          ['secretId', minted.secretId],
          ['secretKey', minted.secretKey],
          ['token', minted.token],
        ]) {
          await this.credentials.set(STS_CREDENTIAL_REFS[field], value)
        }
      } catch (error) {
        try {
          await this.unsetDerived()
        } catch {
          // Preserve the original write failure.
        }
        throw error
      }
      if (this.disposed) return
      this.hasDerived = true
      this.state = 'active'
      this.expiresAt = minted.expiresAt
      this.lastRefreshAt = this.now()
      this.lastError = undefined
      const delay = minted.expiresAt - this.settings.stsRefreshBeforeSeconds * 1000 - this.now()
      this.schedule(Math.max(1000, delay))
    } catch (error) {
      if (this.disposed) return
      this.state = 'error'
      this.lastError = shortMessage(error instanceof Error ? error.message : error, 300)
      if (!this.hasDerived) this.expiresAt = undefined
      else if (!Number.isFinite(this.expiresAt) || this.expiresAt <= this.now()) {
        try {
          await this.unsetDerived()
        } catch {
          // Keep the refresh error as the reported diagnostic.
        }
        this.expiresAt = undefined
      }
      this.schedule(STS_REFRESH_RETRY_MS)
    }
  }
}
