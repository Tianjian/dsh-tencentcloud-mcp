/**
 * Browser half of dsh-tencentcloud-mcp.
 *
 * Adds a left-sidebar entry and a main panel that show the credential and
 * official-MCP connection state returned by the Host's authenticated
 * `/api/tencentcloud-mcp/status` route. The panel polls only while the page is
 * visible and never displays secret values.
 */
window.__ModuleLoader__.load({
  id: 'dsh-tencentcloud-mcp',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'tencentcloud-mcp'
    const PANEL_ID = 'tencentcloud-mcp'
    const STATUS_PATH = '/api/tencentcloud-mcp/status'
    const POLL_INTERVAL_MS = 4000
    const FETCH_TIMEOUT_MS = 8000
    const SERVICES = { cvm: 'CVM', tat: 'TAT', lighthouse: 'Lighthouse', cos: 'COS', as: 'AS' }

    const en = {
      'panel': 'Tencent Cloud',
      'title': 'Tencent Cloud MCP',
      'subtitle': 'Official Tencent Cloud MCP servers connected through DeepSeek Harness.',
      'refresh': 'Refresh',
      'refreshing': 'Refreshing…',
      'retry': 'Retry',
      'loading': 'Loading status…',
      'credentials': 'Credentials',
      'configured': 'Configured',
      'notConfigured': 'Not configured',
      'source': 'Source',
      'credentialsHint': 'Save both refs in the DSH credential store (~/.dsh/.credentials.yaml) or export them before starting DSH. Servers connect automatically when both become available.',
      'servers': 'Official MCP servers',
      'noServers': 'No official MCP servers are registered.',
      'skipped': 'Skipped services',
      'region': 'Region',
      'toolLoading': 'Tool loading',
      'toolLoadingOnDemand': 'on-demand',
      'toolLoadingEager': 'eager',
      'tools': 'tools',
      'status.connected': 'Connected',
      'status.waitingCredentials': 'Waiting for credentials',
      'status.waitingAuthorization': 'Waiting for authorization',
      'status.connecting': 'Connecting',
      'status.reconnecting': 'Reconnecting',
      'status.failed': 'Failed',
      'status.closed': 'Closed',
      'status.disabled': 'Disabled',
      'status.unknown': 'Not registered',
      'footerTools': 'Official tools appear as mcp__<serverName>__*. In on-demand mode, load them first with mcp__<serverName>__load_tools.',
      'footerPrivacy': 'This page shows credential availability and connection state only; secret values are never returned.',
      'error.auth': 'Authentication is required. Reload the DSH page and sign in again.',
      'error.forbidden': 'This panel is available to the DSH owner only.',
      'error.missing': 'The status endpoint is not available. Reload the plugin or restart DSH.',
      'error.invalid': 'The status response was not valid.',
      'error.network': 'Could not load the Tencent Cloud MCP status.',
      'error.timeout': 'The status request timed out. Try again.',
      'skip.missingExecutable': 'Required executable was not found',
      'skip.cosBucketMissing': 'Set cosBucket before enabling COS',
      'skip.registrationFailed': 'Server registration failed',
      'skip.unknown': 'Service was not registered',
      'source.file': 'Credential store',
      'source.env': 'Launch environment',
      'lastUpdated': 'Last updated',
      'staleData': 'Showing the last successful status.',
      'statusUpdated': 'Status updated',
    }

    const zh = {
      'panel': '腾讯云',
      'title': '腾讯云 MCP',
      'subtitle': '通过 DeepSeek Harness 接入的腾讯云官方 MCP 服务。',
      'refresh': '刷新',
      'refreshing': '刷新中…',
      'retry': '重试',
      'loading': '正在加载状态…',
      'credentials': '凭据',
      'configured': '已配置',
      'notConfigured': '未配置',
      'source': '来源',
      'credentialsHint': '请把两个凭据引用保存到 DSH 凭据库（~/.dsh/.credentials.yaml），或在启动 DSH 前导出环境变量。两项都可用后服务会自动连接。',
      'servers': '官方 MCP 服务',
      'noServers': '没有已注册的官方 MCP 服务。',
      'skipped': '已跳过的服务',
      'region': '地域',
      'toolLoading': '工具加载',
      'toolLoadingOnDemand': '按需加载',
      'toolLoadingEager': '立即加载',
      'tools': '个工具',
      'status.connected': '已连接',
      'status.waitingCredentials': '等待凭据',
      'status.waitingAuthorization': '等待授权',
      'status.connecting': '连接中',
      'status.reconnecting': '重连中',
      'status.failed': '失败',
      'status.closed': '已关闭',
      'status.disabled': '已停用',
      'status.unknown': '未注册',
      'footerTools': '官方工具以 mcp__<serverName>__* 暴露。按需模式下，先调用 mcp__<serverName>__load_tools 加载后再使用。',
      'footerPrivacy': '此页只显示凭据是否就绪和连接状态，不会返回任何密钥值。',
      'error.auth': '需要登录认证，请刷新 DSH 页面并重新登录。',
      'error.forbidden': '此面板仅对 DSH 所有者开放。',
      'error.missing': '状态接口不可用，请重载插件或重启 DSH。',
      'error.invalid': '状态响应格式异常。',
      'error.network': '无法加载腾讯云 MCP 状态。',
      'error.timeout': '状态请求超时，请重试。',
      'skip.missingExecutable': '未找到所需可执行文件',
      'skip.cosBucketMissing': '启用 COS 前需要设置 cosBucket',
      'skip.registrationFailed': '服务注册失败',
      'skip.unknown': '服务未注册',
      'source.file': '凭据库',
      'source.env': '启动环境',
      'lastUpdated': '上次更新',
      'staleData': '显示上一次成功获取的状态。',
      'statusUpdated': '状态已更新',
    }

    const STATE_KEYS = {
      connected: 'status.connected',
      'waiting-credentials': 'status.waitingCredentials',
      'waiting-authorization': 'status.waitingAuthorization',
      connecting: 'status.connecting',
      reconnecting: 'status.reconnecting',
      failed: 'status.failed',
      closed: 'status.closed',
      disabled: 'status.disabled',
      unknown: 'status.unknown',
    }

    const STATE_TONES = {
      connected: 'success',
      'waiting-credentials': 'warn',
      'waiting-authorization': 'warn',
      connecting: 'warn',
      reconnecting: 'warn',
      failed: 'error',
    }

    const SKIP_KEYS = {
      missingExecutable: 'skip.missingExecutable',
      cosBucketMissing: 'skip.cosBucketMissing',
      registrationFailed: 'skip.registrationFailed',
    }

    const CSS = `
.dsh-tc-page{display:flex;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:14px;line-height:1.6}
.dsh-tc-scroll{flex:1;min-height:0;overflow:auto}
.dsh-tc-content{max-width:820px;margin:0 auto;padding:28px clamp(20px,4vw,40px) 48px;box-sizing:border-box}
.dsh-tc-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:20px}
.dsh-tc-title{margin:0;font-size:20px;line-height:28px;font-weight:500}
.dsh-tc-subtitle{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px}
.dsh-tc-button{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer}
.dsh-tc-button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.dsh-tc-button:disabled{opacity:.55;cursor:default}
.dsh-tc-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-tc-link-button{border:0;background:transparent;padding:0;color:var(--dsw-alias-brand-primary);font:inherit;cursor:pointer;text-decoration:underline}
.dsh-tc-meta{display:flex;flex-wrap:wrap;gap:6px 20px;margin-bottom:16px;font-size:13px}
.dsh-tc-muted{color:var(--dsw-alias-label-secondary)}
.dsh-tc-card{border:0.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-layer-1);padding:16px 18px;margin-bottom:16px}
.dsh-tc-section-title{margin:0 0 10px;font-size:13px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.dsh-tc-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:10px 0;border-top:0.5px solid var(--dsw-alias-border-l1)}
.dsh-tc-row:first-of-type{border-top:0;padding-top:0}
.dsh-tc-row-main{display:flex;flex-direction:column;gap:4px;min-width:0}
.dsh-tc-label{font-weight:500}
.dsh-tc-server-title{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dsh-tc-code{font-family:var(--dsh-code-font-family,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-tc-detail{font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-tc-hint{margin:10px 0 0;padding-top:10px;border-top:0.5px solid var(--dsw-alias-border-l1);font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-tc-badge{display:inline-flex;align-items:center;gap:6px;flex:none;padding:2px 9px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.dsh-tc-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.dsh-tc-badge-success{color:var(--dsw-alias-state-success-primary)}
.dsh-tc-badge-warn{color:var(--dsw-alias-state-warn-primary)}
.dsh-tc-badge-error{color:var(--dsw-alias-state-error-primary)}
.dsh-tc-badge-idle{color:var(--dsw-alias-state-idle-primary)}
.dsh-tc-error{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px;padding:10px 14px;border:0.5px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-md,8px);color:var(--dsw-alias-state-error-primary);font-size:13px}
.dsh-tc-footer{margin:8px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-tc-center{padding:32px 18px;text-align:center;color:var(--dsw-alias-label-secondary)}
.dsh-tc-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media (max-width: 560px){.dsh-tc-row{flex-direction:column;align-items:stretch}.dsh-tc-badge{align-self:flex-start}}
`

    async function fetchStatus(signal) {
      let response
      try {
        response = await fetch(STATUS_PATH, {
          method: 'GET',
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
          signal,
        })
      } catch (error) {
        if (error !== null && typeof error === 'object' && error.name === 'AbortError') throw error
        const failure = new Error('network')
        failure.code = 'network'
        throw failure
      }
      if (!response.ok) {
        const failure = new Error(String(response.status))
        failure.code = response.status === 401
          ? 'auth'
          : response.status === 403 ? 'forbidden'
          : response.status === 404 ? 'missing' : 'network'
        throw failure
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        const failure = new Error('invalid')
        failure.code = 'invalid'
        throw failure
      }
      if (payload === null || typeof payload !== 'object' || !Array.isArray(payload.servers)) {
        const failure = new Error('invalid')
        failure.code = 'invalid'
        throw failure
      }
      return payload
    }

    function errorCodeOf(error) {
      const code = error !== null && typeof error === 'object' ? error.code : undefined
      return code === 'auth' || code === 'forbidden' || code === 'missing' || code === 'invalid'
        ? code
        : 'network'
    }

    function sourceLabel(source, t) {
      if (source === 'file') return t('source.file')
      if (source === 'env') return t('source.env')
      return String(source)
    }

    function skippedText(entry, t) {
      const key = typeof entry.code === 'string' ? SKIP_KEYS[entry.code] : undefined
      if (key === undefined) {
        return typeof entry.reason === 'string' && entry.reason !== '' ? entry.reason : t('skip.unknown')
      }
      const detail = typeof entry.detail === 'string' && entry.detail !== '' ? `: ${entry.detail}` : ''
      return `${t(key)}${detail}`
    }

    function SidebarIcon({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      },
      h('path', { d: 'M6.5 18.5h11a3.5 3.5 0 0 0 .55-6.96A5.5 5.5 0 0 0 7.9 10.6a4 4 0 0 0-1.4 7.9Z' }),
      h('path', { d: 'M9.5 14h5m-1.5-1.5 1.5 1.5-1.5 1.5' }))
    }

    function renderCredential(label, info, t) {
      const configured = Boolean(info && info.configured)
      return h('div', { className: 'dsh-tc-row', key: label },
        h('div', { className: 'dsh-tc-row-main' },
          h('div', { className: 'dsh-tc-server-title' },
            h('span', { className: 'dsh-tc-label' }, label),
            info && typeof info.ref === 'string' && info.ref !== ''
              ? h('code', { className: 'dsh-tc-code' }, info.ref)
              : null),
          info && typeof info.source === 'string' && info.source !== ''
            ? h('span', { className: 'dsh-tc-detail' }, `${t('source')}: ${sourceLabel(info.source, t)}`)
            : null,
          info && typeof info.error === 'string' && info.error !== ''
            ? h('span', { className: 'dsh-tc-detail' }, info.error)
            : null),
        h('span', { className: `dsh-tc-badge dsh-tc-badge-${configured ? 'success' : 'warn'}` },
          h('span', { className: 'dsh-tc-dot' }),
          configured ? t('configured') : t('notConfigured')))
    }

    function renderServer(server, t) {
      const state = typeof server.state === 'string' && Object.prototype.hasOwnProperty.call(STATE_KEYS, server.state)
        ? server.state
        : 'unknown'
      const tone = STATE_TONES[state] ?? 'idle'
      return h('div', { className: 'dsh-tc-row', key: server.serverName },
        h('div', { className: 'dsh-tc-row-main' },
          h('div', { className: 'dsh-tc-server-title' },
            h('span', { className: 'dsh-tc-label' }, SERVICES[server.service] ?? String(server.service ?? '')),
            h('code', { className: 'dsh-tc-code' }, String(server.serverName ?? ''))),
          state === 'connected' && Number.isFinite(server.toolCount)
            ? h('span', { className: 'dsh-tc-detail' }, `${server.toolCount} ${t('tools')}`)
            : null,
          state !== 'connected' && typeof server.detail === 'string' && server.detail !== ''
            ? h('span', { className: 'dsh-tc-detail' }, server.detail)
            : null),
        h('span', { className: `dsh-tc-badge dsh-tc-badge-${tone}` },
          h('span', { className: 'dsh-tc-dot' }),
          t(STATE_KEYS[state])))
    }

    function renderSkipped(skipped, t) {
      if (!Array.isArray(skipped) || skipped.length === 0) return null
      return h('section', { className: 'dsh-tc-card' },
        h('h2', { className: 'dsh-tc-section-title' }, t('skipped')),
        skipped.map((entry) => h('div', { className: 'dsh-tc-row', key: String(entry.serverName ?? entry.service) },
          h('div', { className: 'dsh-tc-row-main' },
            h('span', { className: 'dsh-tc-label' }, SERVICES[entry.service] ?? String(entry.service ?? '')),
            h('code', { className: 'dsh-tc-code' }, String(entry.serverName ?? '')),
            h('span', { className: 'dsh-tc-detail' }, skippedText(entry, t))))))
    }

    function TencentCloudPage(props) {
      const t = props.t
      const [data, setData] = useState(null)
      const [errorCode, setErrorCode] = useState(null)
      const [loading, setLoading] = useState(true)
      const [updatedAt, setUpdatedAt] = useState(null)
      const alive = useRef(true)
      const inFlight = useRef(null)

      const load = useCallback(async (manual) => {
        if (inFlight.current !== null) {
          if (!manual) return
          inFlight.current.controller.abort()
        }
        const controller = new AbortController()
        const request = { controller, timedOut: false }
        inFlight.current = request
        const timeoutId = setTimeout(() => {
          request.timedOut = true
          controller.abort()
        }, FETCH_TIMEOUT_MS)
        if (manual) setLoading(true)
        try {
          const next = await fetchStatus(controller.signal)
          if (!alive.current || inFlight.current !== request) return
          setData(next)
          setErrorCode(null)
          setUpdatedAt(Date.now())
        } catch (error) {
          if (!alive.current || inFlight.current !== request) return
          const aborted = error !== null && typeof error === 'object' && error.name === 'AbortError'
          if (aborted && !request.timedOut) return
          setErrorCode(request.timedOut ? 'timeout' : errorCodeOf(error))
        } finally {
          clearTimeout(timeoutId)
          if (inFlight.current === request) {
            inFlight.current = null
            if (alive.current) setLoading(false)
          }
        }
      }, [])

      useEffect(() => {
        alive.current = true
        void load(false)
        const timer = setInterval(() => {
          if (document.visibilityState === 'visible') void load(false)
        }, POLL_INTERVAL_MS)
        const onVisibility = () => {
          if (document.visibilityState === 'visible') void load(false)
        }
        document.addEventListener('visibilitychange', onVisibility)
        return () => {
          alive.current = false
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisibility)
          if (inFlight.current !== null) {
            inFlight.current.controller.abort()
            inFlight.current = null
          }
        }
      }, [load])

      const refresh = () => { void load(true) }
      const credentials = data && typeof data.credentials === 'object' && data.credentials !== null
        ? data.credentials
        : {}
      const bothConfigured = Boolean(credentials.secretId && credentials.secretId.configured
        && credentials.secretKey && credentials.secretKey.configured)
      const updatedText = updatedAt === null ? '' : new Date(updatedAt).toLocaleTimeString()

      return h('div', { className: 'dsh-tc-page' },
        h('style', null, CSS),
        h('span', {
          className: 'dsh-tc-sr',
          role: 'status',
          'aria-live': 'polite',
        }, loading
          ? t('loading')
          : errorCode !== null
            ? t(`error.${errorCode}`)
            : updatedAt !== null ? t('statusUpdated') : ''),
        h('div', { className: 'dsh-tc-scroll' },
          h('div', { className: 'dsh-tc-content' },
            h('header', { className: 'dsh-tc-heading' },
              h('div', null,
                h('h1', { className: 'dsh-tc-title' }, t('title')),
                h('p', { className: 'dsh-tc-subtitle' }, t('subtitle'))),
              h('button', {
                type: 'button',
                className: 'dsh-tc-button',
                'aria-busy': loading ? 'true' : 'false',
                onClick: refresh,
              }, loading ? t('refreshing') : t('refresh'))),
            errorCode !== null
              ? h('div', { className: 'dsh-tc-error', role: 'alert' },
                  h('span', null, t(`error.${errorCode}`), data !== null ? ` ${t('staleData')}` : ''),
                  h('button', { type: 'button', className: 'dsh-tc-link-button', onClick: refresh }, t('retry')))
              : null,
            data === null && loading
              ? h('div', { className: 'dsh-tc-card dsh-tc-center' }, t('loading'))
              : null,
            data !== null
              ? h(React.Fragment, null,
                  h('div', { className: 'dsh-tc-meta' },
                    h('span', null, `${t('region')}: ${String(data.region ?? '')}`),
                    h('span', null, `${t('toolLoading')}: ${data.toolLoading === 'eager' ? t('toolLoadingEager') : t('toolLoadingOnDemand')}`),
                    updatedAt !== null ? h('span', null, `${t('lastUpdated')}: ${updatedText}`) : null),
                  h('section', { className: 'dsh-tc-card' },
                    h('h2', { className: 'dsh-tc-section-title' }, t('credentials')),
                    renderCredential('SecretId', credentials.secretId, t),
                    renderCredential('SecretKey', credentials.secretKey, t),
                    !bothConfigured
                      ? h('p', { className: 'dsh-tc-hint' }, t('credentialsHint'))
                      : null),
                  h('section', { className: 'dsh-tc-card' },
                    h('h2', { className: 'dsh-tc-section-title' }, t('servers')),
                    Array.isArray(data.servers) && data.servers.length > 0
                      ? data.servers.map((server) => renderServer(server, t))
                      : h('p', { className: 'dsh-tc-muted' }, t('noServers'))),
                  renderSkipped(data.skipped, t),
                  h('p', { className: 'dsh-tc-footer' }, t('footerTools')),
                  h('p', { className: 'dsh-tc-footer' }, t('footerPrivacy')))
              : null)))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'tencentcloud-mcp: dictionaries')
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 25,
          locale: NS,
          label: () => t('panel'),
        }, SidebarIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, TencentCloudPage))
      },
    }
  },
})
