# dsh-tencentcloud-mcp

[![Test](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml/badge.svg)](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DeepSeek Harness (DSH) Host plugin that connects the official Tencent Cloud MCP servers to the agent. It registers the servers through `ctx.mcpManager`, resolves your Tencent Cloud `SecretId` / `SecretKey` from the DSH credential store as runtime templates, exposes the official tools under their normal `mcp__<serverName>__*` names, and adds a status panel to the Web UI left sidebar.

> Community project: not affiliated with or endorsed by Tencent Cloud or DeepSeek.

Repository: <https://github.com/Tianjian/dsh-tencentcloud-mcp>

## Official servers included

| Service | Server name (tool namespace) | Pinned launch command | Local requirements |
|---|---|---|---|
| CVM cloud servers | `tencent_cvm` (`mcp__tencent_cvm__*`) | `uvx --with 'mcp<2' mcp-server-cvm==0.1.12` | `uvx` |
| TAT automation assistant | `tencent_tat` (`mcp__tencent_tat__*`) | `uvx --with 'mcp<2' mcp-server-tat==0.1.5` | `uvx` |
| Lighthouse lightweight servers | `tencent_lighthouse` (`mcp__tencent_lighthouse__*`) | `npx -y lighthouse-mcp-server@1.0.0` | Node.js / `npx` |
| COS + CI object storage | `tencent_cos` (`mcp__tencent_cos__*`) | `npx -y cos-mcp@1.1.1` | Node.js / `npx`, bucket name |
| AS auto scaling | `tencent_as` (`mcp__tencent_as__*`) | `uvx --with 'mcp<2' mcp-server-as==0.1.1` | `uvx` |

Tool counts observed with these pinned versions: CVM 34, TAT 3, Lighthouse 57, COS 58, AS 7. Upstream versions are pinned in `OFFICIAL_PACKAGES` in `lib/tencent.js`; see `CONTRIBUTING.md` for the update procedure.

The `--with 'mcp<2'` argument works around a real upstream issue: `mcp-server-cvm`, `mcp-server-tat`, and `mcp-server-as` declare `mcp>=1.0.0`, while the current PyPI `mcp` 2.x removed the `Server.list_tools` decorator they use. Pinning the SDK to `<2` lets the official packages start normally.

## Requirements

- DSH `^0.3.0-rc.2`
- Node.js `>= 22.19.0`
- `uv` / `uvx` on `PATH` for CVM, TAT, and AS
- Node.js / `npx` on `PATH` for Lighthouse and COS
- Verified on Linux with DSH `0.3.0-rc.2` and Node.js `24.22.3`. macOS should work with the same tools; Windows is not verified yet.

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

Or export both variables before starting DSH (or put them in the workspace `.env` / `~/.dsh/.env`). The local credential store watches its file, so a saved value is picked up without restarting the Host; servers move from `waiting-credentials` to `connecting` automatically.

CVM, TAT, Lighthouse, and AS receive the credentials through environment variables. COS receives `Region`, `Bucket`, `SecretId`, `SecretKey`, and optional `DatasetName` through environment variables as well, so credentials do not appear in process command lines.

Use a CAM sub-account with only the permissions you need, and prefer temporary credentials or a restricted key.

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

Example override in the profile `cordis.patch.yml` (a row override replaces the complete `config`):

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
2. Call `tencentcloud_status` to verify credentials, registered servers, connection state, and any skipped services.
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

To list all tools currently available to you, see the on-demand catalog in the system prompt or use the relevant `mcp__tencent_*__load_tools` tool. Status output never includes secret values.

**Cloud write operations are real.** Creating, deleting, starting/stopping, resizing, changing firewall rules, running commands, or uploading objects acts on your Tencent Cloud account and may incur charges. Confirm destructive actions with the user before calling them.

## Web UI

The plugin adds a **Tencent Cloud** entry to the DSH Web UI left sidebar, next to the built-in panels. Selecting it opens the Tencent Cloud panel, which polls the authenticated same-origin route `GET /api/tencentcloud-mcp/status` while the page is visible and shows:

- whether the SecretId and SecretKey credential refs are configured and their source (never the values);
- password-masked inputs to set or rotate SecretId and SecretKey, saved through DSH's own `credentials` Remote API, with inline success/error feedback and a confirmed **Clear stored value** action for values stored in the credential store;
- a link to the Tencent Cloud API key management console (`https://console.cloud.tencent.com/cam/capi`) for creating or locating the SecretId / SecretKey;
- the configured region and tool-loading mode;
- each registered official MCP server's live connection state, tool count, and short error text;
- skipped services and why they were not registered;
- manual **Refresh** / **Retry** controls.

The status route requires a live authenticated owner peer and returns the same structured snapshot used by `tencentcloud_status`; it contains no secret values. Credential writes use the DSH `credentials` Remote namespace (`set` / `unset`) rather than a plugin-specific secret endpoint, so DSH owns the credential store and its access rules. Saved values are never returned to the browser or displayed again; inputs are cleared after a successful save. Panel copy is localized in English and Chinese. The browser bundle is declared through `dsh.client` for the Web platform, so the Host plugin still works in Headless/SDK profiles where no Web server or sidebar exists.

## Security

See [SECURITY.md](SECURITY.md) for the full security model and reporting instructions. In short:

- Credentials stay in DSH's credential store and are resolved through `${credential:...}` templates; COS credentials use environment variables instead of argv.
- `tencentcloud_status` reports credential availability and connection state, never values.
- The Web UI panel reads `GET /api/tencentcloud-mcp/status`, an owner-only, authentication-required same-origin route returning the same non-secret snapshot.
- Credential entry in the Web UI submits values directly to DSH's `credentials` Remote (`set`/`unset`); the plugin does not log, return, or persist them in its own config or status data.
- Official MCP servers run as local subprocesses with your OS user and can perform any action your Tencent Cloud credentials permit; scope them with a least-privilege CAM sub-account.
- Do not open public issues containing `SecretId`, `SecretKey`, tokens, or private logs.

## Verification and limitations

- Automated tests cover config validation, service definitions and package pins, credential template construction (including COS env-only secrets), executable resolution, server registration/disposal, shared status collection/response rendering, the client module's sidebar/main-panel registration and dictionary parity, and the credential Remote calls plus failure mapping (including error truncation and missing-ref handling). The installed bundle was activated in a running DSH `0.3.0-rc.2` Web profile, the official servers were started through DSH's MCP manager, and the sidebar/main slot registrations were checked in the live Client.
- The Web UI is split between `client.js` (sidebar entry and panel) and the authenticated Host status route, with credential writes delegated to DSH's `credentials` Remote. Browser visual rendering and interactive credential-form flows are not covered by automated tests; the installed plugin activation is checked in the running Client, and the credential form should be reviewed in the running Web UI after upgrading.
- Live Tencent Cloud API calls require your own credentials and were not exercised here. Cloud write tools act on your real account and may incur charges.
- Only official **stdio/local** MCP servers are registered. Official hosted MCP plaza endpoints use legacy SSE (`https://mcp-api.tencent-cloud.com/sse/<token>`); DSH's MCP client transport supports `stdio` and `streamable-http`, so those SSE-only services (for example CLS, DNSPod, some Go-source-only servers) are not included.
- Upstream official packages are pinned to tested versions. Tool names and counts may change when you update them; follow `CONTRIBUTING.md` and keep `--with 'mcp<2'` until upstream fixes its `mcp` dependency constraint.

## Development

```sh
cd dsh-tencentcloud-mcp
npm run check
npm test
npm pack --dry-run
```

The package has no npm runtime dependencies; it uses the DSH Host's `@deepseek-ai/dsh-tools` and `@deepseek-ai/schemastery`, plus the `uvx`/`npx` commands that launch the official MCP servers.

The GitHub Actions workflow in `.github/workflows/test.yml` runs the syntax check and unit tests on Node.js 22 and 24 for every push and pull request.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
