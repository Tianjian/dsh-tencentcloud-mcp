# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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

[Unreleased]: https://github.com/Tianjian/dsh-tencentcloud-mcp/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/Tianjian/dsh-tencentcloud-mcp/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Tianjian/dsh-tencentcloud-mcp/releases/tag/v0.1.0
