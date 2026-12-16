# Security

## Supported versions

Security fixes are applied to the latest `0.3.x` release on the `main` branch.

## Reporting a vulnerability

Please do not open a public issue for an exploitable vulnerability or include live credentials in any report.

- Use GitHub's private vulnerability reporting for this repository: <https://github.com/Tianjian/dsh-tencentcloud-mcp/security/advisories/new>
- Include the affected version, reproduction steps, impact, and the smallest useful proof of concept.
- Remove `SecretId`, `SecretKey`, OAuth tokens, and other credentials from logs, screenshots, and configuration snippets.

Issues in an upstream Tencent Cloud MCP server or CLI package should be reported to that upstream project as well.

## Security model

- Tencent Cloud credentials stay in the DSH credential store (or in the launch environment / `.env` layers supported by DSH). They are never stored in this plugin's configuration.
- `TENCENTCLOUD_SECRET_ID` and `TENCENTCLOUD_SECRET_KEY` are referenced as `${credential:...}` runtime templates in MCP server environment variables. DSH's MCP client resolves them at spawn time and redacts resolved values from diagnostics.
- COS credentials are passed to `cos-mcp` through environment variables (`SecretId`, `SecretKey`, `Region`, `Bucket`, `DatasetName`), not through command-line arguments, so they do not appear in the process list.
- `tencentcloud_status` reports only whether credentials are configured, their source, connection state, and bounded error text. It never returns credential values.
- The Web UI panel reads `GET /api/tencentcloud-mcp/status`, an owner-only, authentication-required same-origin route on the DSH Web server that returns the same non-secret status snapshot.
- Credential configuration in the panel submits values only to DSH's `credentials` Remote namespace (`set` / `unset`). The plugin does not add a custom secret-write endpoint, never returns stored values, clears the input after a successful save, and accepts clearing a stored value only after an inline confirmation.
- Official MCP servers run as local child processes with the same OS user as DSH. They can perform any cloud operation the configured Tencent Cloud credential permits.
- Cloud write tools (for example `RunInstances`, `TerminateInstances`, firewall changes, `RunCommand`, and `putObject`) act on your real Tencent Cloud account and may incur charges. Use a CAM sub-account with least privilege and confirm destructive actions before invoking them.
- Official MCP packages are pinned to the versions listed in `README.md`. Review and test changes to those pins before releasing a new plugin version.

This plugin is community-maintained and is not an official Tencent Cloud or DeepSeek product.
