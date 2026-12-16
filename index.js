import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import {
  buildServerDefinitions,
  formatStatus,
  GUIDANCE,
  validateConfig,
} from './lib/tencent.js'

export const name = 'tencentcloud-mcp'
export const inject = ['tools', 'mcpManager', 'credentials']

export const Config = Schema.object({
  region: Schema.string().default('ap-guangzhou'),
  enableCvm: Schema.boolean().default(true),
  enableTat: Schema.boolean().default(true),
  enableLighthouse: Schema.boolean().default(true),
  enableCos: Schema.boolean().default(false),
  enableAs: Schema.boolean().default(false),
  cosBucket: Schema.string().default(''),
  cosDatasetName: Schema.string().default(''),
  cosRegion: Schema.string().default(''),
  toolLoading: Schema.union([Schema.const('on-demand'), Schema.const('eager')]).default('on-demand'),
  secretIdRef: Schema.string().default('TENCENTCLOUD_SECRET_ID'),
  secretKeyRef: Schema.string().default('TENCENTCLOUD_SECRET_KEY'),
  uvxPath: Schema.string().default('uvx'),
  npxPath: Schema.string().default('npx'),
  startupTimeoutMs: Schema.number().min(1000).max(600000).default(90000),
  announceToAgent: Schema.boolean().default(true),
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
    homedir: undefined,
    execPath: process.execPath,
  })
  const registered = []
  const skipped = []

  ctx.effect(() => {
    const disposers = []
    for (const definition of definitions) {
      if (!definition.enabled) continue
      if (definition.skipReason !== null) {
        skipped.push({
          service: definition.service,
          serverName: definition.serverName,
          reason: definition.skipReason,
        })
        continue
      }
      try {
        const dispose = ctx.mcpManager.register(definition.serverName, {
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
          args: definition.args,
        })
        disposers.push(dispose)
      } catch (error) {
        skipped.push({
          service: definition.service,
          serverName: definition.serverName,
          reason: `registration failed: ${error instanceof Error ? error.message : String(error)}`,
        })
      }
    }
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Disposal is best effort; the manager owns the child lifecycle.
        }
      }
    }
  }, 'tencentcloud-mcp: official MCP servers')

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
      const credentials = {}
      for (const [field, ref] of [
        ['secretId', settings.secretIdRef],
        ['secretKey', settings.secretKeyRef],
      ]) {
        try {
          const info = await ctx.credentials.describe(ref)
          credentials[field] = {
            ref,
            configured: Boolean(info?.configured),
            ...(info?.source ? { source: info.source } : {}),
          }
        } catch (error) {
          credentials[field] = {
            ref,
            configured: false,
            error: error instanceof Error ? error.message : String(error),
          }
        }
      }
      const live = ctx.mcpManager.list()
      return formatStatus({
        settings,
        registered,
        skipped,
        live,
        credentials,
      })
    },
  })

  ctx.effect(() => ctx.tools.register(statusTool), 'tencentcloud-mcp: status tool')
}
