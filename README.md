# dsh-tencentcloud-mcp

[![Test](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml/badge.svg)](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DeepSeek Harness (DSH) Host plugin that connects the official Tencent Cloud MCP servers to the agent. It registers the servers through `ctx.mcpManager`, supports static credentials or **STS AssumeRole** credentials that are automatically refreshed from a least-privilege bootstrap identity, exposes the official tools under their normal `mcp__<serverName>__*` names, and adds a status panel to the Web UI left sidebar.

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
- Upstream verified Linux with DSH `0.3.0-rc.2` and Node.js `24.22.3`. This local branch adds Windows `PATHEXT` executable resolution and tests for it; live Tencent Cloud connections still depend on your credentials and upstream tools.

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

### STS temporary credentials (recommended)

Tencent Cloud's [security practices](https://cloud.tencent.com/document/product/598/10592) and [access-key rotation guidance](https://cloud.tencent.com/document/product/598/123925) strongly advise against using root-account access keys. Switch this plugin to STS AssumeRole:

- Create a least-privilege CAM **role** that grants only the cloud APIs MCP needs. Do not give the role administrator or root permissions.
- Create a dedicated programmatic **CAM sub-user** with permission only to call `sts:AssumeRole` for that role, and allow that sub-user in the role's trust policy. Do not grant cloud-resource management permissions or use a root-account key.
- Save this sub-user's bootstrap SecretId / SecretKey in DSH. They are still long-lived credentials: protect, audit, and rotate them at least every 90 days as Tencent Cloud recommends. Their permissions should allow only exchanging for the role.
- Configure `stsRoleArn` in the profile's `cordis.patch.yml` (see the example below). The Host calls STS; MCP subprocesses receive only temporary role credentials. By default credentials live 3600 seconds and refresh 300 seconds before expiry.

> STS is not "keyless". Using a root-account key as the bootstrap credential retains the full root-account risk. Replace it with a dedicated low-privilege sub-user and disable/delete the root key you used before. If compliance forbids storing any long-lived API key on this machine, use SAML/OIDC/enterprise SSO, workload identity, or an external credential broker; this plugin does not implement those interactive login flows.

See [docs/STS.md](docs/STS.md) for the full feasibility analysis, upstream compatibility notes, and threat model.

**STS support with the pinned upstream versions:**

- CVM, TAT, and AS: supported. The pinned Python servers construct the Tencent Cloud SDK `Credential` with only SecretId/SecretKey. In STS mode only, the bundled `lib/python-sts/sitecustomize.py` supplies `TENCENTCLOUD_TOKEN`; an explicit token is never overwritten.
- Lighthouse: the upstream server reads `TENCENTCLOUD_TOKEN`; the plugin supplies it in STS mode.
- COS: `cos-mcp@1.1.1` does not forward a session token, so COS is skipped with `stsUnsupported` in STS mode. Use COS only in a static-credential profile and assess its long-lived-key risk separately.

**Bootstrap references in STS mode:**

`secretIdRef` / `secretKeyRef` still default to `TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY` in the DSH credential store, but in STS mode they are used only as bootstrap credentials and are never passed to MCP subprocesses. The plugin writes temporary role credentials under separate references `TENCENTCLOUD_MCP_STS_TMP_SECRET_ID`, `TENCENTCLOUD_MCP_STS_TMP_SECRET_KEY`, and `TENCENTCLOUD_MCP_STS_TOKEN`. They are only template inputs for DSH's `${credential:...}` resolution and never appear in config, status, tool results, or logs. DSH's local credential store is persistent, so derived temporary values remain on this machine's credential store until expiry or the next activation; after the plugin is disabled they expire naturally.

**Profile example with STS enabled:**

```yaml
- id: tencentcloud-mcp
  config:
    region: ap-guangzhou
    enableCvm: true
    enableTat: true
    enableLighthouse: true
    enableCos: false
    enableAs: false
    cosBucket: ''
    cosDatasetName: ''
    cosRegion: ''
    toolLoading: on-demand
    secretIdRef: TENCENTCLOUD_SECRET_ID
    secretKeyRef: TENCENTCLOUD_SECRET_KEY
    uvxPath: uvx
    npxPath: npx
    startupTimeoutMs: 300000
    announceToAgent: true
    stsRoleArn: qcs::cam::uin/100000000001:roleName/dsh-mcp-role
    stsRoleSessionName: dsh-tencentcloud-mcp
    stsDurationSeconds: 3600
    stsRefreshBeforeSeconds: 300
```

Replace `stsRoleArn` with the role ARN from the CAM console. A row override replaces the complete `config`; adjust other fields as needed. If `enableCos: true` is combined with STS, COS is skipped with `stsUnsupported`. `stsDurationSeconds` must not exceed the role's maximum session duration. A failed refresh keeps still-valid cached role credentials and retries every 30 seconds; expired derived refs are removed. Rotating the bootstrap credentials triggers a fresh exchange.

### Static credentials (compatibility mode)

When `stsRoleArn` is empty (the default), the original static mode is used:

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

In static mode as well, use a CAM sub-account with only the permissions you need; do not create an access key for the root account. Switch to STS mode above for stronger credential hygiene.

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
| `startupTimeoutMs` | `300000` | Per-server startup budget. The 5-minute default accommodates cold `uvx`/`npx` dependency downloads on slower networks; values may be 1000–600000 |
| `announceToAgent` | `true` | Add the short usage guidance for `tencentcloud_status` |
| `stsRoleArn` | `""` | CAM role ARN to assume; non-empty enables STS AssumeRole temporary credentials, empty keeps static mode |
| `stsRoleSessionName` | `dsh-tencentcloud-mcp` | STS RoleSessionName, 2–128 characters matching `[\w+=,.@_-]` |
| `stsDurationSeconds` | `3600` | Requested STS lifetime in seconds, integer 900–43200; also limited by the role's maximum session duration |
| `stsRefreshBeforeSeconds` | `300` | Refresh this many seconds before expiry; at least 30 and less than `stsDurationSeconds` |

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
    startupTimeoutMs: 300000
    announceToAgent: true
    stsRoleArn: ''
    stsRoleSessionName: dsh-tencentcloud-mcp
    stsDurationSeconds: 3600
    stsRefreshBeforeSeconds: 300
```

## Usage

1. Choose STS or static mode and save the two bootstrap/static credential refs as above.
2. Call `tencentcloud_status` to verify the credential mode, STS state and expiry (when enabled), registered servers, connection state, and any skipped services.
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

- whether the SecretId and SecretKey credential refs are configured and their source (never the values); in STS mode these fields are labelled as bootstrap credentials;
- in STS mode, the role ARN, temporary-credential state, expiry, last refresh time, and last error; temporary credential values cannot be viewed or edited in the panel;
- password-masked inputs to set or rotate SecretId and SecretKey, saved through DSH's own `credentials` Remote API, with inline success/error feedback and a confirmed **Clear stored value** action for values stored in the credential store;
- a link to the Tencent Cloud API key management console (`https://console.cloud.tencent.com/cam/capi`) for creating or locating the SecretId / SecretKey;
- the configured region and tool-loading mode;
- each registered official MCP server's live connection state, tool count, and short error text;
- skipped services and why they were not registered;
- manual **Refresh** / **Retry** controls.

The status route requires a live authenticated owner peer and returns the same structured snapshot used by `tencentcloud_status`; it contains no secret values. Credential writes use the DSH `credentials` Remote namespace (`set` / `unset`) rather than a plugin-specific secret endpoint, so DSH owns the credential store and its access rules. Saved values are never returned to the browser or displayed again; inputs are cleared after a successful save. Panel copy is localized in English and Chinese. The browser bundle is declared through `dsh.client` for the Web platform, so the Host plugin still works in Headless/SDK profiles where no Web server or sidebar exists.

## Security

See [SECURITY.md](SECURITY.md) for the full security model and reporting instructions. In short:

- Credentials stay in DSH's credential store and are resolved through `${credential:...}` templates; COS credentials use environment variables instead of argv. Do not create root-account access keys.
- In STS mode, bootstrap credentials are used only in the Host to sign requests to the fixed `sts.tencentcloudapi.com` endpoint; MCP subprocesses receive only short-lived role credentials. The default lifetime is one hour with refresh five minutes before expiry; failed refreshes keep unexpired cached credentials and retry every 30 seconds. Derived temporary refs are stored briefly in DSH's local credential store and expire after the plugin is disabled. Using a root key as the bootstrap credential does not remove root-account risk.
- `tencentcloud_status` reports credential availability, credential mode, STS refresh state/expiry, and connection state, never bootstrap or temporary credential values.
- The Web UI panel reads `GET /api/tencentcloud-mcp/status`, an owner-only, authentication-required same-origin route returning the same non-secret snapshot.
- Credential entry in the Web UI submits values directly to DSH's `credentials` Remote (`set`/`unset`); the plugin does not log, return, or persist them in its own config or status data.
- Official MCP servers run as local subprocesses with your OS user and can perform any action your Tencent Cloud credentials permit; scope them with a least-privilege CAM sub-account.
- Do not open public issues containing `SecretId`, `SecretKey`, tokens, or private logs.

## Verification and limitations

- Automated tests cover config validation, service definitions and package pins, static and STS credential template construction, TC3-HMAC-SHA256 signing (matching a fixed vector from Tencent Cloud's official Node SDK), AssumeRole response parsing, STS manager caching/early refresh/retry/expiry cleanup/no status leakage, COS `stsUnsupported` skipping, Windows `PATHEXT` command resolution, shared status collection/response rendering, the client module's sidebar/main-panel registration and dictionary parity, and credential Remote calls plus failure mapping. This local branch was hot-loaded in the running DSH 0.3.0-rc.3 Web/Desktop profile and the official MCP tool status was checked.
- The Web UI is split between `client.js` (sidebar entry and panel) and the authenticated Host status route, with credential writes delegated to DSH's `credentials` Remote. Browser visual rendering and interactive credential-form flows are not covered by automated tests; the installed plugin activation is checked in the running Client, and the credential form should be reviewed in the running Web UI after upgrading.
- No Tencent Cloud bootstrap credentials or role were available here, so **no live STS AssumeRole or Tencent Cloud API call was exercised**. TC3 signing was compared against Tencent Cloud's official Node SDK, and the token compatibility hook was exercised in the pinned `mcp-server-cvm` uv/Python environment. Role trust, CAM permissions, live connections, and expiry-driven refreshes still need verification in your account. Cloud write tools act on your real account and may incur charges.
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
