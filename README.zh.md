# dsh-tencentcloud-mcp

DeepSeek Harness（DSH）Host 插件：把腾讯云官方 MCP Server 接入 DSH。插件通过 `ctx.mcpManager` 注册官方 MCP 服务，从 DSH 凭据库读取腾讯云 `SecretId` / `SecretKey` 并以运行时模板传给子进程，官方工具以原本的 `mcp__<serverName>__*` 名称暴露给 agent。

仓库地址：<https://github.com/Tianjian/dsh-tencentcloud-mcp>

## 内置的官方服务

| 服务 | serverName（工具命名空间） | 启动命令 | 本地依赖 |
|---|---|---|---|
| CVM 云服务器 | `tencent_cvm`（`mcp__tencent_cvm__*`） | `uvx --with 'mcp<2' mcp-server-cvm` | `uvx` |
| TAT 自动化助手 | `tencent_tat`（`mcp__tencent_tat__*`） | `uvx --with 'mcp<2' mcp-server-tat` | `uvx` |
| Lighthouse 轻量应用服务器 | `tencent_lighthouse`（`mcp__tencent_lighthouse__*`） | `npx -y lighthouse-mcp-server` | Node.js / `npx` |
| COS 对象存储 + 数据万象 | `tencent_cos`（`mcp__tencent_cos__*`） | `npx -y cos-mcp --cos-config=...` | Node.js / `npx`、存储桶名 |
| AS 弹性伸缩 | `tencent_as`（`mcp__tencent_as__*`） | `uvx --with 'mcp<2' mcp-server-as` | `uvx` |

构建时实测工具数量（上游可能变化）：CVM 34、TAT 3、Lighthouse 57、COS 58、AS 7。

`--with 'mcp<2'` 是对一个真实上游问题的兼容处理：`mcp-server-cvm`、`mcp-server-tat`、`mcp-server-as` 声明 `mcp>=1.0.0`，但当前 PyPI 的 `mcp` 2.x 移除了它们使用的 `Server.list_tools` 装饰器。把 SDK 约束到 `<2` 后这三个官方包可正常启动。

## 环境要求

- DSH `^0.3.0-rc.2`（本插件在运行中的 DSH 0.3.0-rc.2 上构建并验证）
- Node.js `>= 22.19.0`
- CVM / TAT / AS 需要 `uv` / `uvx` 在 `PATH` 中
- Lighthouse / COS 需要 Node.js / `npx` 在 `PATH` 中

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

也可以在启动 DSH 前导出这两个环境变量，或写入工作区 `.env` / `~/.dsh/.env`。本地凭据库会监听文件变化，保存后无需重启 Host，对应 MCP 服务会自动从 `waiting-credentials` 进入 `connecting`。建议使用最小权限的 CAM 子账号，控制密钥用途。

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

在 profile 的 `cordis.patch.yml` 中完整覆盖该行配置时，记得写出全部字段（该层会整体替换 `config`）。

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

## 验证与限制

- 插件激活、配置校验、可执行文件解析、模板构造、状态渲染由 `npm test` 覆盖；已在运行中的 DSH 0.3.0-rc.2 Web profile 安装激活，并验证 DSH MCP 管理器能启动这些官方 MCP 服务。
- 真实腾讯云 API 调用需要你自己的凭据，本环境未实际执行。云资源的创建、删除、启停、改防火墙等写操作会作用于真实账号并可能计费，操作前请确认。
- 只注册官方 **stdio/本地** MCP Server。腾讯云 MCP 广场的云托管地址使用旧版 SSE（`https://mcp-api.tencent-cloud.com/sse/<token>`），而 DSH MCP 客户端只支持 `stdio` 与 `streamable-http`，因此仅提供 SSE 或仅提供 Go 源码的服务（例如 CLS、DNSPod 等）没有包含在内。
- 上游服务可能更新工具名或依赖；如确认上游已修复 `mcp` 2.x 兼容问题，再考虑去掉 `--with 'mcp<2'`。

## 开发

```sh
cd dsh-tencentcloud-mcp
npm run check
npm test
npm pack --dry-run
```

包本身没有 npm 运行时依赖，使用 DSH Host 自带的 `@deepseek-ai/dsh-tools` 与 `@deepseek-ai/schemastery`，其余依赖是启动官方 MCP Server 的 `uvx`/`npx`。

`.github/workflows/test.yml` 中的 GitHub Actions 工作流会在每次 push 和 pull request 时运行语法检查与单元测试。
