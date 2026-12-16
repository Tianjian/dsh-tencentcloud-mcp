# Security

## Supported versions

Security fixes are applied to the latest `0.4.x` release on the `main` branch.

## Reporting a vulnerability

Please do not open a public issue for an exploitable vulnerability or include live credentials in any report.

- Use GitHub's private vulnerability reporting for this repository: <https://github.com/Tianjian/dsh-tencentcloud-mcp/security/advisories/new>
- Include the affected version, reproduction steps, impact, and the smallest useful proof of concept.
- Remove `SecretId`, `SecretKey`, OAuth tokens, and other credentials from logs, screenshots, and configuration snippets.

Issues in an upstream Tencent Cloud MCP server or CLI package should be reported to that upstream project as well.

## Security model

- Tencent Cloud credentials stay in the DSH credential store (or in the launch environment / `.env` layers supported by DSH). They are never stored in this plugin's configuration.
- **Recommended STS mode:** setting `stsRoleArn` makes `secretIdRef` / `secretKeyRef` bootstrap-only credentials. The plugin signs `sts:AssumeRole` locally with TC3-HMAC-SHA256, never logs the bootstrap SecretKey or the returned temporary credentials, and asks for short-lived role credentials (default 1 hour, 900–43200 seconds). Tencent Cloud strongly recommends against root-account access keys; use a dedicated programmatic CAM sub-account that can only assume a least-privilege role, and disable or delete any root-account key after migration.
- STS-issued `TmpSecretId`, `TmpSecretKey`, and `Token` are separate from the bootstrap refs. They are written to the DSH credential store under plugin-owned refs (`TENCENTCLOUD_MCP_STS_TMP_SECRET_ID`, `TENCENTCLOUD_MCP_STS_TMP_SECRET_KEY`, `TENCENTCLOUD_MCP_STS_TOKEN`) so DSH's `${credential:...}` templates can resolve and redact them. They are not written to plugin configuration, status output, tool results, logs, command-line arguments, or browser responses. Because DSH's local credential store is persistent, these short-lived values remain on disk until they are replaced/cleared or expire; if the plugin is disabled mid-cycle, the stored values expire naturally. The next STS activation clears them before minting replacements.
- The five-minute (configurable) pre-expiry refresh window is a cache, not a new long-term credential. A failed refresh keeps still-valid cached role credentials, retries every 30 seconds, and removes the derived refs once they expire. The long-lived bootstrap credential remains the security boundary. STS does not make a root-account key safe: if a root key is used as the bootstrap credential, its full-account risk remains. For higher assurance, avoid local long-lived keys entirely with federation/workload identity or an external credential broker; this plugin does not implement SAML/OIDC login.
- `TENCENTCLOUD_SECRET_ID` and `TENCENTCLOUD_SECRET_KEY` are referenced as `${credential:...}` runtime templates in MCP server environment variables. DSH's MCP client resolves them at spawn time and redacts resolved values from diagnostics. In STS mode the official server environment receives templates for the temporary refs plus `TENCENTCLOUD_TOKEN`; the bootstrap refs are never passed to MCP server processes.
- Pinned `mcp-server-cvm@0.1.12`, `mcp-server-tat@0.1.5`, and `mcp-server-as@0.1.1` construct the Tencent Cloud Python SDK `Credential(secret_id, secret_key)` without its optional token argument. For STS mode only, the plugin adds its bundled `lib/python-sts/` directory to those three `uvx` subprocesses via `PYTHONPATH`. Its `sitecustomize.py` fills `TENCENTCLOUD_TOKEN` only when the token argument is omitted; an explicit token is preserved. This does not intercept network traffic or replace TLS verification. Review this compatibility hook when upgrading the Python MCP packages. Lighthouse reads `TENCENTCLOUD_TOKEN` itself. Pinned `cos-mcp@1.1.1` does not forward a session token, so COS is skipped with `stsUnsupported` in STS mode rather than launched with invalid credentials.
- COS credentials are passed to `cos-mcp` through environment variables (`SecretId`, `SecretKey`, `Region`, `Bucket`, `DatasetName`), not through command-line arguments, so they do not appear in the process list.
- `tencentcloud_status` reports only whether credentials are configured, their source, credential mode, STS refresh state/expiry, connection state, and bounded error text. It never returns credential values.
- The Web UI panel reads `GET /api/tencentcloud-mcp/status`, an owner-only, authentication-required same-origin route on the DSH Web server that returns the same non-secret status snapshot.
- Credential configuration in the panel submits values only to DSH's `credentials` Remote namespace (`set` / `unset`). The plugin does not add a custom secret-write endpoint, never returns stored values, clears the input after a successful save, and accepts clearing a stored value only after an inline confirmation.
- Official MCP servers run as local child processes with the same OS user as DSH. In STS mode they receive only role-scoped temporary credentials; scope the role and its session policy with least privilege. The plugin does not impose a session policy itself.
- Cloud write tools (for example `RunInstances`, `TerminateInstances`, firewall changes, `RunCommand`, and `putObject`) act on your real Tencent Cloud account and may incur charges. Use a CAM sub-account with least privilege and confirm destructive actions before invoking them.
- Official MCP packages are pinned to the versions listed in `README.md`. Review and test changes to those pins before releasing a new plugin version.

This plugin is community-maintained and is not an official Tencent Cloud or DeepSeek product.
