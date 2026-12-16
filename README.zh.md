# dsh-tencentcloud-mcp

[![Test](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml/badge.svg)](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DeepSeek Harness（DSH）Host 插件：把腾讯云官方 MCP Server 接入 DSH。插件通过 `ctx.mcpManager` 注册官方 MCP 服务，从 DSH 凭据库解析腾讯云 `SecretId` / `SecretKey` 并作为运行时模板传给子进程，官方工具以原本的 `mcp__<serverName>__*` 名称暴露给 agent，并在 Web UI 左侧边栏增加状态面板。

> 社区项目，与腾讯云、DeepSeek 官方无隶属关系，也不代表其背书。

仓库地址：<https://github.com/Tianjian/dsh-tencentcloud-mcp>

## 内置的官方服务

| 服务 | serverName（工具命名空间） | 固定版本的启动命令 | 本地依赖 |
|---|---|---|---|
| CVM 云服务器 | `tencent_cvm`（`mcp__tencent_cvm__*`） | `uvx --with 'mcp<2' mcp-server-cvm==0.1.12` | `uvx` |
| TAT 自动化助手 | `tencent_tat`（`mcp__tencent_tat__*`） | `uvx --with 'mcp<2' mcp-server-tat==0.1.5` | `uvx` |
| Lighthouse 轻量应用服务器 | `tencent_lighthouse`（`mcp__tencent_lighthouse__*`） | `npx -y lighthouse-mcp-server@1.0.0` | Node.js / `npx` |
| COS 对象存储 + 数据万象 | `tencent_cos`（`mcp__tencent_cos__*`） | `npx -y cos-mcp@1.1.1` | Node.js / `npx`、存储桶名 |
| AS 弹性伸缩 | `tencent_as`（`mcp__tencent_as__*`） | `uvx --with 'mcp<2' mcp-server-as==0.1.1` | `uvx` |

上述固定版本实测工具数量：CVM 34、TAT 3、Lighthouse 57、COS 58、AS 7。上游包版本固定在 `lib/tencent.js` 的 `OFFICIAL_PACKAGES` 中，升级步骤见 `CONTRIBUTING.md`。

`--with 'mcp<2'` 是对一个真实上游问题的兼容处理：`mcp-server-cvm`、`mcp-server-tat`、`mcp-server-as` 声明 `mcp>=1.0.0`，但当前 PyPI 的 `mcp` 2.x 移除了它们使用的 `Server.list_tools` 装饰器。把 SDK 约束到 `<2` 后这三个官方包可正常启动。

## 环境要求

- DSH `^0.3.0-rc.2`
- Node.js `>= 22.19.0`
- CVM / TAT / AS 需要 `uv` / `uvx` 在 `PATH` 中
- Lighthouse / COS 需要 Node.js / `npx` 在 `PATH` 中
- 已在 Linux、DSH `0.3.0-rc.2`、Node.js `24.22.3` 上验证。macOS 使用相同工具应可运行；Windows 尚未验证。

插件会在 `PATH` 以及常见安装目录（`~/.local/bin`、`~/.cargo/bin`、`~/.local/share/pnpm`、`/usr/local/bin` 等）中解析可执行文件；可用 `uvxPath`、`npxPath` 覆盖。

## 安装

可直接从 GitHub 安装到 profile：

```sh
dsh plugin --profile web add github:Tianjian/dsh-tencentcloud-mcp
```

也可以安装本地 checkout：

```sh
dsh plugin --profile web add /absolute/path/to/dsh-tencentcloud-mcp
```

## 凭据配置

密钥不写入插件配置。插件默认引用 DSH 凭据库的标准 ref `TENCENTCLOUD_SECRET_ID`、`TENCENTCLOUD_SECRET_KEY`（可用 `secretIdRef` / `secretKeyRef` 改成别的名字）；MCP 管理器以运行时模板解析，并在诊断信息中脱敏。

写入 `~/.dsh/.credentials.yaml`（属主为当前用户，文件权限 `600`，目录权限 `700`）：

```yaml
version: 1
refs:
  TENCENTCLOUD_SECRET_ID: your-secret-id
  TENCENTCLOUD_SECRET_KEY: your-secret-key
```

也可以在启动 DSH 前导出这两个环境变量，或写入工作区 `.env` / `~/.dsh/.env`。本地凭据库会监听文件变化，保存后无需重启 Host，对应 MCP 服务会自动从 `waiting-credentials` 进入 `connecting`。

CVM、TAT、Lighthouse、AS 通过环境变量接收凭据。COS 通过环境变量接收 `Region`、`Bucket`、`SecretId`、`SecretKey` 以及可选的 `DatasetName`，凭据不会出现在进程命令行参数中。

建议使用最小权限的 CAM 子账号，控制密钥用途。

## 配置项

bundle 补丁（`cordis.patch.yml`）插入 `tencentcloud-mcp` 行，默认值：

| 字段 | 默认值 | 说明 |
|---|---|---|
| `region` | `ap-guangzhou` | 传给 CVM/TAT/Lighthouse/AS 的 `TENCENTCLOUD_REGION`，也是 COS 的默认地域 |
| `enableCvm` | `true` | 注册官方 CVM MCP Server |
| `enableTat` | `true` | 注册官方 TAT MCP Server |
| `enableLighthouse` | `true` | 注册官方 Lighthouse MCP Server |
| `enableCos` | `false` | 注册官方 COS MCP Server |
| `enableAs` | `false` | 注册官方 AS MCP Server |
| `cosBucket` | `""` | COS 存储桶名（`bucket-appid`），开启 COS 时必填 |
| `cosDatasetName` | `""` | 可选的 COS MetaInsight 数据集名 |
| `cosRegion` | `""` | COS 存储桶地域，留空使用 `region` |
| `toolLoading` | `on-demand` | `on-demand` 按需加载官方工具 schema，`eager` 立刻全部列出 |
| `secretIdRef` | `TENCENTCLOUD_SECRET_ID` | SecretId 的凭据引用名 |
| `secretKeyRef` | `TENCENTCLOUD_SECRET_KEY` | SecretKey 的凭据引用名 |
| `uvxPath` | `uvx` | `uvx` 命令或绝对路径 |
| `npxPath` | `npx` | `npx` 命令或绝对路径 |
| `startupTimeoutMs` | `90000` | 单个服务启动超时（首次 `uvx`/`npx` 可能下载依赖） |
| `announceToAgent` | `true` | 在系统提示中加入 `tencentcloud_status` 的使用说明 |

在 profile 的 `cordis.patch.yml` 中覆盖该行配置时，记得写出全部字段（该层会整体替换 `config`）。

## 使用

1. 按上面的方式保存两个凭据 ref。
2. 调用 `tencentcloud_status` 查看凭据是否就绪、服务注册与连接状态、被跳过的服务及原因。
3. 默认 `on-demand` 模式下，系统提示会列出每个已连接服务提供的官方工具摘要；先加载需要的工具：

```text
mcp__tencent_cvm__load_tools({ "tools": ["DescribeInstances", "DescribeRegions"] })
```

再调用：

```text
mcp__tencent_cvm__DescribeInstances({ "Region": "ap-guangzhou" })
```

常见操作：

- CVM：`DescribeInstances`、`RunInstances`、`StartInstances`、`StopInstances`、`RebootInstances`、`TerminateInstances`、`CreateSecurityGroupPolicies`、`GetCpuUsageData`
- Lighthouse：实例查询、防火墙规则、快照、监控、通过 TAT 远程命令、`self_test`
- TAT：`SyncRunCommand`、`RunCommand`、`QueryTask`
- COS：`putObject`、`getObject`、`getBucket`、`imageInfo`、`aiSuperResolution`
- AS：`DescribeAutoScalingGroups`、`ExecuteScalingPolicy`、`ModifyDesiredCapacity`

状态工具的输出不包含任何密钥值。

**云上写操作是真实操作。** 创建、删除、启停、变配、修改防火墙、执行命令或上传对象会作用于真实的腾讯云账号并可能计费，执行破坏性操作前请与用户确认。

## Web UI

插件会在 DSH Web UI 左侧边栏增加一个 **腾讯云** 入口（位于内置面板旁）。点击后打开腾讯云面板，页面可见时每 4 秒轮询需要认证的同源接口 `GET /api/tencentcloud-mcp/status`，展示：

- SecretId 与 SecretKey 凭据引用是否已配置及其来源（不显示凭据值）；
- 通过密码遮罩输入框设置或轮换 SecretId / SecretKey，调用 DSH 自带的 `credentials` Remote API 保存，带行内成功/失败反馈；对保存在凭据库中的值提供需二次确认的 **清除已保存值** 操作；
- 提供前往腾讯云访问管理 API 密钥控制台（`https://console.cloud.tencent.com/cam/capi`）的入口链接，用于申请或查看 SecretId / SecretKey；
- 当前地域与工具加载模式；
- 每个已注册官方 MCP 服务的实时连接状态、工具数量和简短错误信息；
- 被跳过的服务及原因；
- 手动 **刷新** / **重试** 按钮。

状态接口要求已认证的 DSH owner Peer，返回与 `tencentcloud_status` 相同的结构化快照，不包含任何密钥。凭据写入使用 DSH 的 `credentials` Remote 命名空间（`set` / `unset`），不新增插件私有的密钥接口，由 DSH 负责凭据存储与访问控制。保存的凭据值不会返回浏览器，也不会再次显示；保存成功后输入框会清空。面板文案支持中英文。浏览器端通过 `dsh.client` 声明为 Web 平台模块；没有 Web server 或侧边栏的 Headless/SDK profile 仍可正常使用 Host 插件能力。

## 安全

完整安全模型与漏洞报告方式见 [SECURITY.md](SECURITY.md)。要点：

- 凭据保留在 DSH 凭据库，通过 `${credential:...}` 模板解析；COS 凭据使用环境变量而非命令行参数。
- `tencentcloud_status` 只报告凭据是否就绪和连接状态，不返回凭据值。
- Web UI 面板读取仅限 owner、需要认证的同源接口 `GET /api/tencentcloud-mcp/status`，只返回同样的非敏感快照。
- Web UI 中的凭据输入直接提交给 DSH 的 `credentials` Remote（`set`/`unset`）；插件不会记录、返回或在自身配置/状态数据中保存凭据值。
- 官方 MCP Server 以当前 OS 用户的本地子进程运行，可执行该腾讯云凭据允许的任何操作；请使用最小权限的 CAM 子账号。
- 不要在公开 issue 中包含 `SecretId`、`SecretKey`、token 或私有日志。

## 验证与限制

- 自动化测试覆盖配置校验、服务定义与包版本固定、凭据模板构造（含 COS 仅通过环境变量传密钥）、可执行文件解析、服务注册/释放、共享状态收集/响应渲染、客户端模块的侧边栏/主面板注册和字典一致性，以及凭据 Remote 调用与失败映射（含错误截断和缺少 ref 的处理）。已在运行中的 DSH `0.3.0-rc.2` Web profile 安装激活，验证 DSH MCP 管理器能启动这些官方 MCP 服务，并在实时 Client 中检查侧边栏与主面板的 slot 注册。
- Web UI 由 `client.js`（侧边栏入口和面板）与需要认证的 Host 状态接口组成，凭据写入委托给 DSH 的 `credentials` Remote；自动化测试不覆盖浏览器中的视觉渲染和凭据表单交互，升级后请在运行中的 DSH Web UI 里检查实际显示和表单操作。
- 真实腾讯云 API 调用需要你自己的凭据，本环境未实际执行。写操作会作用于真实账号并可能计费。
- 只注册官方 **stdio/本地** MCP Server。腾讯云 MCP 广场的云托管地址使用旧版 SSE（`https://mcp-api.tencent-cloud.com/sse/<token>`），而 DSH MCP 客户端只支持 `stdio` 与 `streamable-http`，因此仅提供 SSE 或仅提供 Go 源码的服务（例如 CLS、DNSPod 等）没有包含在内。
- 官方包固定为已测试版本；升级后工具名与数量可能变化。升级请遵循 `CONTRIBUTING.md`，并在上游修复 `mcp` 依赖约束前保留 `--with 'mcp<2'`。

## 开发

```sh
cd dsh-tencentcloud-mcp
npm run check
npm test
npm pack --dry-run
```

包本身没有 npm 运行时依赖，使用 DSH Host 自带的 `@deepseek-ai/dsh-tools` 与 `@deepseek-ai/schemastery`，其余依赖是启动官方 MCP Server 的 `uvx`/`npx`。

`.github/workflows/test.yml` 中的 GitHub Actions 工作流会在每次 push 和 pull request 时在 Node.js 22 与 24 上运行语法检查与单元测试。

## 参与贡献

欢迎贡献。请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 和 [SECURITY.md](SECURITY.md)。

## 许可证

[MIT](LICENSE)
