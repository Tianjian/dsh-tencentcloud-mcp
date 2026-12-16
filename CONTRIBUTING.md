# Contributing

Thanks for considering a contribution to `dsh-tencentcloud-mcp`.

## Requirements

- Node.js `>= 22.19.0`
- DSH `^0.3.0-rc.2` for manual integration testing
- `uvx` (for CVM, TAT, AS) and `npx` (for Lighthouse, COS) only if you test against the live official MCP servers

## Development workflow

The plugin is plain ESM with no build step and no npm runtime dependencies. Pure helpers live in `lib/tencent.js` and `lib/sts.js` so they can be unit-tested with Node's built-in test runner. The STS token hook for the pinned Python MCP servers is in `lib/python-sts/sitecustomize.py`; keep it limited to filling an omitted token and remove it once upstream forwards the token itself.

```sh
npm run check
npm test
npm pack --dry-run
```

The browser half in `client.js` is plain JavaScript loaded through the DSH client module format; its registration and dictionaries are covered by `test/client.test.mjs`. Before opening a pull request:

1. Add or update tests for behavior changes in `test/`.
2. Keep `lib/tencent.js` free of DSH-only imports and keep `index.js` focused on DSH wiring.
3. Update both `README.md` and `README.zh.md` when configuration, supported services, or behavior changes.
4. Add an entry under `Unreleased` (or a new version heading) in `CHANGELOG.md`.
5. Bump the version in `package.json` when changing a published release.

## Updating an official MCP server

The tested package versions are in `OFFICIAL_PACKAGES` in `lib/tencent.js`. When updating one:

1. Re-run the upstream server's MCP handshake (`initialize` + `tools/list`) to confirm it still starts.
2. Update the pinned spec and the tool-count/version notes in both READMEs.
3. Update the tests that assert the command arguments.
4. Record the change in `CHANGELOG.md`.

Keep the `--with 'mcp<2'` workaround for the official Python servers until their `mcp` dependency constraint no longer resolves to the incompatible 2.x API.

## Manual integration check in DSH

Install the local checkout into a profile and reload it:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-tencentcloud-mcp
```

Then call `tencentcloud_status` and confirm the enabled services are registered. If you use test credentials, store them only in a temporary credential-store layer or environment and remove them afterwards; never commit credentials, `.env` files, or `~/.dsh/.credentials.yaml` contents.

Never test STS settings with a real root-account key. Use a disposable least-privilege CAM sub-user/role and remove the derived `TENCENTCLOUD_MCP_STS_*` entries if you stop testing while credentials are still valid.

## Security and secrets

Follow `SECURITY.md`. Never include `SecretId`, `SecretKey`, tokens, or private endpoint URLs in commits, issues, or pull requests. Redact logs before sharing them.

## Conduct

By participating, you agree to follow `CODE_OF_CONDUCT.md`.
