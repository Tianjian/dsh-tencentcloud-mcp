# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-16

### Added

- Optional STS AssumeRole authentication (`stsRoleArn`, `stsRoleSessionName`, `stsDurationSeconds`, `stsRefreshBeforeSeconds`). The Host signs `AssumeRole` with TC3-HMAC-SHA256, caches role-scoped temporary credentials in separate DSH credential references, refreshes them before expiry, retries transient refresh failures, and re-exchanges when bootstrap credentials change.
- Non-secret STS state in `tencentcloud_status` and the Web UI panel, including localized role/expiry/last-refresh/last-error labels and bootstrap-credential guidance. Temporary credentials are never returned by status or logs.
- Bundled Python compatibility hook for pinned CVM/TAT/AS packages that omit the STS token argument. Lighthouse receives `TENCENTCLOUD_TOKEN` directly; COS is skipped with `stsUnsupported` because pinned `cos-mcp@1.1.1` does not forward a token.
- `docs/STS.md`: feasibility analysis based on Tencent Cloud security/STS guidance, upstream compatibility matrix, threat model, verification notes, and setup overview.

### Changed

- `secretIdRef`/`secretKeyRef` act as bootstrap-only references when STS is enabled; MCP subprocess environments receive only templates for the derived temporary refs.
- README, security model, locale metadata, and bundle defaults document STS mode, its limitations, and official security recommendations against root-account keys.

### Fixed

- Raise the default `startupTimeoutMs` from 90 seconds to 5 minutes. On Windows, a cold `uvx` run can spend longer than 90 seconds downloading and extracting Python packages; the old default killed each attempt before the MCP server started. The manager now allows the first successful cold start to finish without needing a manual timeout override.
- Declare the DSH Host peer packages used by the linked checkout so local/profile installation resolves `@deepseek-ai/dsh-tools` and `@deepseek-ai/schemastery`.
- Resolve Windows executables through `PATHEXT` (for example `uvx` to `uvx.exe`), with tests.

## [0.3.1] - 2026-12-16

### Added

- Credential section in the Web UI panel now links to the Tencent Cloud CAM API key management console (`https://console.cloud.tencent.com/cam/capi`) to obtain or create a `SecretId` / `SecretKey`.
- Link opens in a new tab with `noopener noreferrer`, uses theme tokens, and is localized in English and Chinese.

## [0.3.0] - 2026-12-16

### Added

- Credential configuration in the Web UI panel: the SecretId and SecretKey rows now provide masked password inputs, Save buttons, inline success/error feedback, and a confirmed "Clear stored value" action for values stored in the DSH credential store.
- Credential writes go through DSH's own `ctx.remote.credentials.set/unset` Remote API; the plugin stores no secret in its configuration or status payload.
- The panel refreshes the status snapshot immediately after a credential write and shows source/configured state from the shared Host route.
- English and Chinese copy for the credential form, validation, privacy notice, and save/clear outcomes.
- Accessibility: focus moves to the clear confirmation, Escape cancels it and restores focus, the input is linked to its feedback with `aria-invalid`/`aria-describedby`, and confirmation/cancel buttons carry field-specific labels.
- Localized source labels for `project-env`/`user-env` layers and localized missing-reference errors.
- Read-only credential providers (credentials snapshot `writable: false`) disable Save/Clear and show a localized notice; status snapshots now include `writable: false` when the provider reports it.

### Changed

- Client plugin now requires the `remote` and `remote.credentials` services and declares `@deepseek-ai/dsh-api-remotes` in `dsh.client.inject`.

## [0.2.0] - 2026-12-16

### Added

- Browser UI: a `Tencent Cloud` entry in the Web UI left sidebar and a main panel showing credential availability, region, tool-loading mode, live official MCP server state, tool counts, and skipped services.
- Authenticated Host status route `GET /api/tencentcloud-mcp/status` returning the same structured status snapshot used by `tencentcloud_status`, with no secret values.
- Client-side locale dictionaries for English and Chinese and client bundle unit tests.
- `collectStatus` and `createStatusResponse` helpers shared by the tool and the Web UI route.
- Structured skip codes/detail so the Web UI can localize missing-executable, missing-COS-bucket, and registration-failure messages.

### Changed

- `tencentcloud_status` now renders from the shared structured status snapshot.
- Added the `./client` export and `dsh.client` manifest metadata (`platform: web`, sidebar/layout/locale injection) for browser loading at DSH 0.3.0-rc.2.
- The status route is restricted to authenticated owner peers.
- Panel id/`main` key is the package-prefixed `tencentcloud-mcp` and sidebar order is 25 to avoid collisions or ties with built-in panels.
- UI hardening: 8-second fetch timeout so a hung request cannot block polling, distinct 401/403 messages, no disabled Refresh button while loading, last-updated and stale-data markers, and an `aria-live` status region.

## [0.1.1] - 2026-12-16

### Changed

- Pin the official MCP packages to the versions tested by this release: `mcp-server-cvm==0.1.12`, `mcp-server-tat==0.1.5`, `mcp-server-as==0.1.1`, `lighthouse-mcp-server@1.0.0`, and `cos-mcp@1.1.1`.
- Pass COS `Region`, `Bucket`, `SecretId`, `SecretKey`, and optional `DatasetName` through environment variables instead of command-line arguments, keeping credentials out of the process list.
- Shorten and bound connection error text in `tencentcloud_status`, and collapse repeated credential-resolution errors to `waiting for credentials`.
- Extract server registration and disposal into `registerOfficialServers` and cover it with unit tests.
- Add schema descriptions for every plugin configuration field and stricter timeout/path validation.
- Add disclaimers, pinned-version notes, platform support, and security guidance to both READMEs.
- Run CI on Node.js 22 and 24 with read-only workflow permissions and a job timeout.

### Added

- `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `.editorconfig`, issue templates, and a pull request template.
- Tests for package pins, COS environment-variable credential handling, and registration/disposal behavior.

## [0.1.0] - 2026-12-16

Initial release.

- Registers the official Tencent Cloud MCP servers for CVM, TAT, Lighthouse, COS, and AS through the DSH MCP manager.
- Reads `SecretId` / `SecretKey` from DSH credential-store references and resolves them as runtime templates, keeping secrets out of plugin configuration and diagnostics.
- Defaults to on-demand tool loading (`mcp__<server>__load_tools`) to keep official tool schemas out of prompts until needed.
- Adds `tencentcloud_status` for credential availability, live connection state, and skipped-service reasons, plus agent guidance.
- Pins `mcp<2` for the official Python CVM/TAT/AS packages to work around their incompatibility with PyPI `mcp` 2.x.
- Adds plugin metadata in English and Chinese, an icon, unit tests, and a GitHub Actions test workflow.

[Unreleased]: https://github.com/Tianjian/dsh-tencentcloud-mcp/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/Tianjian/dsh-tencentcloud-mcp/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Tianjian/dsh-tencentcloud-mcp/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Tianjian/dsh-tencentcloud-mcp/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/Tianjian/dsh-tencentcloud-mcp/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Tianjian/dsh-tencentcloud-mcp/releases/tag/v0.1.0
