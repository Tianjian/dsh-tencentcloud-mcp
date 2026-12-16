import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import {
  buildServerDefinitions,
  collectStatus,
  createStatusResponse,
  formatStatus,
  GUIDANCE,
  registerOfficialServers,
  validateConfig,
} from './lib/tencent.js'
import { StsCredentialManager } from './lib/sts.js'

export const name = 'tencentcloud-mcp'
export const inject = ['tools', 'mcpManager', 'credentials']

export const Config = Schema.object({
  region: Schema.string().default('ap-guangzhou').description('Tencent Cloud region passed as TENCENTCLOUD_REGION and used as the default COS region.'),
  enableCvm: Schema.boolean().default(true).description('Register the official CVM MCP server.'),
  enableTat: Schema.boolean().default(true).description('Register the official TAT MCP server.'),
  enableLighthouse: Schema.boolean().default(true).description('Register the official Lighthouse MCP server.'),
  enableCos: Schema.boolean().default(false).description('Register the official COS MCP server. Requires cosBucket.'),
  enableAs: Schema.boolean().default(false).description('Register the official Auto Scaling (AS) MCP server.'),
  cosBucket: Schema.string().default('').description('COS bucket name (bucket-appid) used when COS is enabled.'),
  cosDatasetName: Schema.string().default('').description('Optional COS MetaInsight dataset name.'),
  cosRegion: Schema.string().default('').description('COS bucket region; empty uses region.'),
  toolLoading: Schema.union([Schema.const('on-demand'), Schema.const('eager')]).default('on-demand').description('Expose official MCP tools on demand (load_tools) or eagerly.'),
  secretIdRef: Schema.string().default('TENCENTCLOUD_SECRET_ID').description('DSH credential reference name for Tencent Cloud SecretId.'),
  secretKeyRef: Schema.string().default('TENCENTCLOUD_SECRET_KEY').description('DSH credential reference name for Tencent Cloud SecretKey.'),
  uvxPath: Schema.string().default('uvx').description('uvx executable name or absolute path used for CVM, TAT, and AS.'),
  npxPath: Schema.string().default('npx').description('npx executable name or absolute path used for Lighthouse and COS.'),
  startupTimeoutMs: Schema.number().min(1000).max(600000).default(300000).description('Per-server startup timeout in milliseconds. The default allows cold uvx/npx dependency downloads on slower networks.'),
  announceToAgent: Schema.boolean().default(true).description('Add Tencent Cloud MCP usage guidance to the system prompt while the status tool is available.'),
  stsRoleArn: Schema.string().default('').description('CAM role ARN to assume through STS. Non-empty enables short-lived role credentials; empty keeps static credentials.'),
  stsRoleSessionName: Schema.string().default('dsh-tencentcloud-mcp').description('RoleSessionName sent to STS AssumeRole (2-128 characters).'),
  stsDurationSeconds: Schema.number().min(900).max(43200).default(3600).description('Requested lifetime of each STS credential, in seconds (900-43200).'),
  stsRefreshBeforeSeconds: Schema.number().min(30).max(43170).default(300).description('Refresh STS credentials this many seconds before expiry.'),
})

/**
 * Register the official Tencent Cloud MCP servers selected by the plugin config
 * and expose a status tool for credentials, connectivity, and skipped services.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @param {Record<string, unknown>} rawConfig - resolved row config.
 */
export function apply(ctx, rawConfig) {
  const settings = validateConfig(rawConfig)
  const definitions = buildServerDefinitions(settings, {
    path: process.env.PATH ?? '',
    execPath: process.execPath,
  })
  let registration
  const sts = settings.stsRoleArn === ''
    ? undefined
    : new StsCredentialManager({ credentials: ctx.credentials, settings })

  ctx.effect(() => {
    registration = registerOfficialServers(ctx.mcpManager, definitions, settings)
    return () => registration?.dispose()
  }, 'tencentcloud-mcp: official MCP servers')

  if (sts !== undefined) {
    ctx.effect(() => {
      void sts.start()
      return () => sts.dispose()
    }, 'tencentcloud-mcp: STS credential refresh')
    ctx.on('credentials/reference-updated', (ref) => {
      if (ref === settings.secretIdRef || ref === settings.secretKeyRef) sts.notifyBaseCredentialsChanged()
    })
  }

  const statusTool = defineTool({
    name: 'tencentcloud_status',
    description: 'Show the Tencent Cloud official MCP setup: credential availability, enabled services, live connection states, and skipped services. Never returns secret values or tokens.',
    ...(settings.announceToAgent ? {
      guidance: {
        section: 'tencentcloud-official-mcp',
        order: 'MCP_SERVERS',
        text: GUIDANCE,
        retirement: 'The earlier Tencent Cloud official MCP instructions no longer apply.',
      },
    } : {}),
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      const status = await collectStatus({
        settings,
        registered: registration?.registered ?? [],
        skipped: registration?.skipped ?? [],
        mcpManager: ctx.mcpManager,
        credentials: ctx.credentials,
        sts: sts?.snapshot(),
      })
      return formatStatus(status)
    },
  })

  ctx.effect(() => ctx.tools.register(statusTool), 'tencentcloud-mcp: status tool')

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      path: '/api/tencentcloud-mcp/status',
      auth: 'required',
      resource: async (_request, peer) => {
        // Keep this local-admin status view owner-only, matching other
        // authenticated Host control routes.
        if (peer === undefined || peer.principal?.kind !== 'owner') {
          return new Response('forbidden', {
            status: 403,
            headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
          })
        }
        return createStatusResponse(await collectStatus({
          settings,
          registered: registration?.registered ?? [],
          skipped: registration?.skipped ?? [],
          mcpManager: ctx.mcpManager,
          credentials: ctx.credentials,
          sts: sts?.snapshot(),
        }))
      },
    }), 'tencentcloud-mcp: status route')
  })
}
