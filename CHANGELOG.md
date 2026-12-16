# Changelog

## 0.1.0 - 2026-12-16

Initial release.

- Registers the official Tencent Cloud MCP servers for CVM, TAT, Lighthouse, COS, and AS through the DSH MCP manager.
- Reads `SecretId` / `SecretKey` from DSH credential-store references and resolves them as runtime templates, keeping secrets out of plugin configuration and diagnostics.
- Defaults to on-demand tool loading (`mcp__<server>__load_tools`) to keep official tool schemas out of prompts until needed.
- Adds `tencentcloud_status` for credential availability, live connection state, and skipped-service reasons, plus agent guidance.
- Pins `mcp<2` for the official Python CVM/TAT/AS packages to work around their incompatibility with PyPI `mcp` 2.x.
- Adds plugin metadata in English and Chinese, an icon, unit tests, and a GitHub Actions test workflow.
