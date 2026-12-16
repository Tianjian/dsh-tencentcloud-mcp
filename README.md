# dsh-tencentcloud-mcp

DeepSeek Harness (DSH) Host plugin that connects the official Tencent Cloud MCP servers to the agent. It registers the servers through `ctx.mcpManager`, passes your Tencent Cloud `SecretId` / `SecretKey` from the DSH credential store as runtime templates, and exposes the official tools under their normal `mcp__<serverName>__*` names.

Repository: <https://github.com/Tianjian/dsh-tencentcloud-mcp>

## Official servers included

| Service | Server name (tool namespace) | Launch command | Local requirements |
|---|---|---|---|
| CVM cloud servers | `tencent_cvm` (`mcp__tencent_cvm__*`) | `uvx --with 'mcp<2' mcp-server-cvm` | `uvx` |
| TAT automation assistant | `tencent_tat` (`mcp__tencent_tat__*`) | `uvx --with 'mcp<2' mcp-server-tat` | `uvx` |
| Lighthouse lightweight servers | `tencent_lighthouse` (`mcp__tencent_lighthouse__*`) | `npx -y lighthouse-mcp-server` | Node.js / `npx` |
| COS + CI object storage | `tencent_cos` (`mcp__tencent_cos__*`) | `npx -y cos-mcp --cos-config=...` | Node.js / `npx`, bucket name |
| AS auto scaling | `tencent_as` (`mcp__tencent_as__*`) | `uvx --with 'mcp<2' mcp-server-as` | `uvx` |

Tool counts observed at build time (upstream may change): CVM 34, TAT 3, Lighthouse 57, COS 58, AS 7.

The `--with 'mcp<2'` argument works around a real upstream issue: `mcp-server-cvm`, `mcp-server-tat`, and `mcp-server-as` declare `mcp>=1.0.0`, while the current PyPI `mcp` 2.x removed the `Server.list_tools` decorator they use. Pinning the SDK to `<2` lets the official packages start normally.

## Requirements

- DSH `^0.3.0-rc.2` (the running Host version this bundle was built and tested on)
- Node.js `>= 22.19.0`
- `uv` / `uvx` on `PATH` for CVM, TAT, and AS
- Node.js / `npx` on `PATH` for Lighthouse and COS

The plugin resolves executables from `PATH` plus common install directories (`~/.local/bin`, `~/.cargo/bin`, `~/.local/share/pnpm`, `/usr/local/bin`, ...). `uvxPath` and `npxPath` override the lookup.

## Installation

Install directly from GitHub into a profile:

```sh
dsh plugin --profile web add github:Tianjian/dsh-tencentcloud-mcp
```

Or install a local checkout:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-tencentcloud-mcp
```

## Credentials

Secrets are never stored in the plugin config. The plugin references the standard DSH credential refs `TENCENTCLOUD_SECRET_ID` and `TENCENTCLOUD_SECRET_KEY` (configurable with `secretIdRef` / `secretKeyRef`). The MCP manager resolves them as runtime templates and redacts resolved values from diagnostics.

Save them in `~/.dsh/.credentials.yaml` (owned by you, file mode `600`, directory mode `700`):

```yaml
version: 1
refs:
  TENCENTCLOUD_SECRET_ID: your-secret-id
  TENCENTCLOUD_SECRET_KEY: your-secret-key
```

Or export both variables before starting DSH (or put them in the workspace `.env` / `~/.dsh/.env`). The local credential store watches its file, so a saved value is picked up without restarting the Host; servers move from `waiting-credentials` to `connecting` automatically. Use a CAM sub-account with only the permissions you need, and prefer temporary credentials or a restricted key.

## Configuration

The bundle patch (`cordis.patch.yml`) inserts row `tencentcloud-mcp`. Defaults:

| Field | Default | Meaning |
|---|---|---|
| `region` | `ap-guangzhou` | `TENCENTCLOUD_REGION` for CVM/TAT/Lighthouse/AS and the default COS bucket region |
| `enableCvm` | `true` | Register the official CVM MCP server |
| `enableTat` | `true` | Register the official TAT MCP server |
| `enableLighthouse` | `true` | Register the official Lighthouse MCP server |
| `enableCos` | `false` | Register the official COS MCP server |
| `enableAs` | `false` | Register the official AS MCP server |
| `cosBucket` | `""` | COS bucket name (`bucket-appid`); required when `enableCos` is true |
| `cosDatasetName` | `""` | Optional COS MetaInsight dataset name |
| `cosRegion` | `""` | COS bucket region; empty uses `region` |
| `toolLoading` | `on-demand` | `on-demand` keeps official tool schemas out of every prompt until loaded; `eager` lists them immediately |
| `secretIdRef` | `TENCENTCLOUD_SECRET_ID` | Credential ref for SecretId |
| `secretKeyRef` | `TENCENTCLOUD_SECRET_KEY` | Credential ref for SecretKey |
| `uvxPath` | `uvx` | Command or absolute path for `uvx` |
| `npxPath` | `npx` | Command or absolute path for `npx` |
| `startupTimeoutMs` | `90000` | Per-server startup budget (first `uvx`/`npx` run may download packages) |
| `announceToAgent` | `true` | Add the short usage guidance for `tencentcloud_status` |

Example override in the profile `cordis.patch.yml`:

```yaml
- id: tencentcloud-mcp
  config:
    region: ap-guangzhou
    enableCvm: true
    enableTat: true
    enableLighthouse: true
    enableCos: true
    enableAs: false
    cosBucket: my-bucket-1234567890
    cosDatasetName: ''
    cosRegion: ap-guangzhou
    toolLoading: on-demand
    secretIdRef: TENCENTCLOUD_SECRET_ID
    secretKeyRef: TENCENTCLOUD_SECRET_KEY
    uvxPath: uvx
    npxPath: npx
    startupTimeoutMs: 90000
    announceToAgent: true
```

## Usage

1. Save the two credential refs as above.
2. Ask `tencentcloud_status` to verify credentials, registered servers, connection state, and any skipped services.
3. In the default `on-demand` mode, the system prompt lists the official tools each connected server offers. Load the ones you need first:

```text
mcp__tencent_cvm__load_tools({ "tools": ["DescribeInstances", "DescribeRegions"] })
```

Then call them:

```text
mcp__tencent_cvm__DescribeInstances({ "Region": "ap-guangzhou" })
```

Example operations:

- CVM: `DescribeInstances`, `RunInstances`, `StartInstances`, `StopInstances`, `RebootInstances`, `TerminateInstances`, `CreateSecurityGroupPolicies`, `GetCpuUsageData`
- Lighthouse: instance queries, firewall rules, snapshots, monitoring, remote command via TAT, `self_test`
- TAT: `SyncRunCommand`, `RunCommand`, `QueryTask`
- COS: `putObject`, `getObject`, `getBucket`, `imageInfo`, `aiSuperResolution`
- AS: `DescribeAutoScalingGroups`, `ExecuteScalingPolicy`, `ModifyDesiredCapacity`

To list all tools currently available to you, see the on-demand catalog in the system prompt or use the relevant `mcp__tencent_*__load_tools` tool. Status tool output never includes secret values.

## Verification and limitations

- The plugin activation, config validation, executable resolution, template construction, and status rendering are covered by `npm test`; the installed bundle was activated in the running DSH 0.3.0-rc.2 Web profile and the official servers were started through DSH's MCP manager.
- Live Tencent Cloud API calls require your own credentials and were not exercised here. Cloud write tools (create/delete/start/stop/firewall changes) act on your real account and may incur charges.
- Only official **stdio/local** MCP servers are registered. Official hosted MCP plaza endpoints use legacy SSE (`https://mcp-api.tencent-cloud.com/sse/<token>`); DSH's MCP client transport supports `stdio` and `streamable-http`, so those SSE-only services (for example CLS, DNSPod, some Go-source-only servers) are not included.
- Upstream official servers may change tool names or dependencies; adjust `enable*` flags and remove `--with 'mcp<2'` only after verifying the upstream fix.

## Development

```sh
cd dsh-tencentcloud-mcp
npm run check
npm test
npm pack --dry-run
```

The package has no npm runtime dependencies; it uses the DSH Host's `@deepseek-ai/dsh-tools` and `@deepseek-ai/schemastery`, plus the `uvx`/`npx` commands that launch the official MCP servers.

The GitHub Actions workflow in `.github/workflows/test.yml` runs the syntax check and unit tests on every push and pull request.
