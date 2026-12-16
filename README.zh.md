# dsh-tencentcloud-mcp

[![Test](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml/badge.svg)](https://github.com/Tianjian/dsh-tencentcloud-mcp/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DeepSeek Harness（DSH）Host 插件：把腾讯云官方 MCP Server 接入 DSH。插件通过 `ctx.mcpManager` 注册官方 MCP 服务，支持原有静态凭据，或通过 **STS AssumeRole** 将最小权限引导凭据换成短期角色凭据并自动刷新；官方工具以原本的 `mcp__<serverName>__*` 名称暴露给 agent，并在 Web UI 左侧边栏增加状态面板。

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
- 上游原本在 Linux、DSH `0.3.0-rc.2`、Node.js `24.22.3` 上验证。当前本地分支补充了 Windows `PATHEXT` 命令解析与对应测试；真实腾讯云连接仍需结合自己的凭据和上游工具验证。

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

### STS 临时凭证（推荐）

腾讯云[安全实践](https://cloud.tencent.com/document/product/598/10592)和[密钥轮转建议](https://cloud.tencent.com/document/product/598/123925)明确不建议使用主账号访问密钥。推荐把本插件切换到 STS AssumeRole：

- CAM 中创建一个最小权限的**角色**，只授权 MCP 实际需要的云 API；不要把管理员或主账号权限直接交给角色。
- 创建一个仅供程序访问的专用 **CAM 子用户**，只授予该角色所需的 `sts:AssumeRole` 权限，并由角色信任策略允许该子用户扮演。不要给它云资源管理权限，更不要使用主账号密钥。
- 在 DSH 中保存这个子用户的引导 SecretId / SecretKey。它们仍属于长期密钥，必须按腾讯云建议保护、至少每 90 天轮换并审计；它的权限应只够换取角色凭据。
- 在 profile 的 `cordis.patch.yml` 中配置 `stsRoleArn`（见下方示例）。插件在 Host 内调用 STS，MCP 子进程只接收短期角色凭据；默认 3600 秒有效、到期前 300 秒自动刷新。

> STS 不是“无密钥”。如果仍把主账号密钥当引导凭据，主账号的全部风险仍然存在。请改用专用低权限子用户，并禁用、删除原来使用的主账号密钥。若合规要求本机完全不保存长期 API 密钥，应使用 SAML/OIDC/企业 SSO、工作负载身份或外部受控代理；本插件未实现这些登录流程。

完整的可行性、上游兼容性和威胁模型见 [docs/STS.md](docs/STS.md)。

**STS 支持范围（固定上游版本）：**

- CVM、TAT、AS：支持。上游 Python 服务只传 SecretId/SecretKey 给 SDK，插件仅在 STS 模式通过随包发布的 `lib/python-sts/sitecustomize.py` 补传 `TENCENTCLOUD_TOKEN`；不会覆盖显式 token。
- Lighthouse：上游原生读取 `TENCENTCLOUD_TOKEN`，插件在 STS 模式传入。
- COS：`cos-mcp@1.1.1` 未转发临时 Token，因此 STS 模式下会被跳过并显示 `stsUnsupported`；不要在 STS profile 中依赖 COS。COS 目前只能在静态凭据 profile 中使用，长期密钥风险需另行评估。

**引导凭据引用（STS 模式）：**

`secretIdRef` / `secretKeyRef` 仍默认指向 DSH 凭据库的 `TENCENTCLOUD_SECRET_ID`、`TENCENTCLOUD_SECRET_KEY`，但在 STS 模式下只作为引导凭据保存、不会传给 MCP 子进程。临时角色凭据由插件自动写入独立引用 `TENCENTCLOUD_MCP_STS_TMP_SECRET_ID`、`TENCENTCLOUD_MCP_STS_TMP_SECRET_KEY`、`TENCENTCLOUD_MCP_STS_TOKEN`；这些临时值只作为 DSH `${credential:...}` 模板解析来源，不出现在配置、状态、工具结果或日志里。DSH 本地凭据库是持久化的，因此派生临时值在有效期或下次激活前会留在本机凭据库中；插件停用后它们自然过期。

**启用 STS 的 profile 配置示例：**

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

把 `stsRoleArn` 换成你在 CAM 控制台复制的角色 ARN；它会整体替换该行的配置，其余字段按需调整。`enableCos: true` 与 STS 同时配置时 COS 会以 `stsUnsupported` 跳过。`stsDurationSeconds` 不能超过角色允许的最大会话时间。刷新失败时保留尚未过期的旧角色凭据并每 30 秒重试；过期后清除派生引用。引导凭据轮换后会自动重新申请。

### 静态凭据（兼容模式）

`stsRoleArn` 为空（默认）时使用原有静态模式：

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

静态模式下也请使用最小权限的 CAM 子账号，控制密钥用途；不要为主账号创建访问密钥。需要更高安全性时请切换到上面的 STS 模式。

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
| `startupTimeoutMs` | `300000` | 单个服务启动超时；默认 5 分钟，避免首次 `uvx`/`npx` 下载并解压依赖较慢时被过早终止，可设 1000–600000 |
| `announceToAgent` | `true` | 在系统提示中加入 `tencentcloud_status` 的使用说明 |
| `stsRoleArn` | `""` | 要扮演的 CAM 角色 ARN；非空启用 STS AssumeRole 短期凭据，空则静态模式 |
| `stsRoleSessionName` | `dsh-tencentcloud-mcp` | STS 会话名，2–128 字符，匹配 `[\w+=,.@_-]` |
| `stsDurationSeconds` | `3600` | 请求的 STS 凭据有效期（秒），900–43200 的整数；同时受角色最大会话时间限制 |
| `stsRefreshBeforeSeconds` | `300` | 到期前多少秒刷新，至少 30 且小于 `stsDurationSeconds` |

在 profile 的 `cordis.patch.yml` 中覆盖该行配置时，记得写出全部字段（该层会整体替换 `config`）；启用 STS 的完整示例见上文“STS 临时凭证（推荐）”，静态模式则保持 `stsRoleArn: ''`。

## 使用

1. 选择 STS 模式或静态模式，按上面的方式保存两个引导/静态凭据 ref。
2. 调用 `tencentcloud_status` 查看凭据模式、STS 状态/到期时间（若启用）、服务注册与连接状态、被跳过的服务及原因。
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

- SecretId 与 SecretKey 凭据引用是否已配置及其来源（不显示凭据值）；STS 模式下这些字段标为引导凭据；
- STS 模式下的角色 ARN、临时凭据状态、过期时间、最近刷新时间与最后错误；临时凭据值不可在面板中查看或编辑；
- 通过密码遮罩输入框设置或轮换 SecretId / SecretKey，调用 DSH 自带的 `credentials` Remote API 保存，带行内成功/失败反馈；对保存在凭据库中的值提供需二次确认的 **清除已保存值** 操作；
- 提供前往腾讯云访问管理 API 密钥控制台（`https://console.cloud.tencent.com/cam/capi`）的入口链接，用于申请或查看 SecretId / SecretKey；
- 当前地域与工具加载模式；
- 每个已注册官方 MCP 服务的实时连接状态、工具数量和简短错误信息；
- 被跳过的服务及原因；
- 手动 **刷新** / **重试** 按钮。

状态接口要求已认证的 DSH owner Peer，返回与 `tencentcloud_status` 相同的结构化快照，不包含任何密钥。凭据写入使用 DSH 的 `credentials` Remote 命名空间（`set` / `unset`），不新增插件私有的密钥接口，由 DSH 负责凭据存储与访问控制。保存的凭据值不会返回浏览器，也不会再次显示；保存成功后输入框会清空。面板文案支持中英文。浏览器端通过 `dsh.client` 声明为 Web 平台模块；没有 Web server 或侧边栏的 Headless/SDK profile 仍可正常使用 Host 插件能力。

## 安全

完整安全模型与漏洞报告方式见 [SECURITY.md](SECURITY.md)。要点：

- 凭据保留在 DSH 凭据库，通过 `${credential:...}` 模板解析；COS 凭据使用环境变量而非命令行参数。不要为主账号创建密钥。
- STS 模式下引导凭据只在 Host 内用于向固定的 `sts.tencentcloudapi.com` 签名请求；MCP 子进程只拿短期角色凭据。默认 1 小时、到期前 5 分钟自动刷新，失败保留未过期缓存并每 30 秒重试。临时派生引用会短暂保存在 DSH 本地凭据库，插件停用后自然过期。若引导凭据仍是主账号密钥，风险并未消除。
- `tencentcloud_status` 只报告凭据是否就绪、凭据模式、STS 刷新状态/到期时间与连接状态，不返回任何引导或临时凭据值。
- Web UI 面板读取仅限 owner、需要认证的同源接口 `GET /api/tencentcloud-mcp/status`，只返回同样的非敏感快照。
- Web UI 中的凭据输入直接提交给 DSH 的 `credentials` Remote（`set`/`unset`）；插件不会记录、返回或在自身配置/状态数据中保存凭据值。
- 官方 MCP Server 以当前 OS 用户的本地子进程运行，可执行该腾讯云凭据允许的任何操作；请使用最小权限的 CAM 子账号。
- 不要在公开 issue 中包含 `SecretId`、`SecretKey`、token 或私有日志。

## 验证与限制

- 自动化测试覆盖配置校验、服务定义与包版本固定、静态和 STS 凭据模板构造、TC3-HMAC-SHA256 签名（与腾讯云官方 Node SDK 的固定向量一致）、AssumeRole 响应解析、STS 管理器缓存/提前刷新/重试/过期清理/不泄漏到状态、COS 的 `stsUnsupported` 跳过、Windows `PATHEXT` 命令解析、共享状态收集/响应渲染、客户端模块侧边栏/主面板注册和字典一致性，以及凭据 Remote 调用与失败映射。本地分支已在运行中的 DSH 0.3.0-rc.3 Web/Desktop profile 热加载并验证官方 MCP 工具状态。
- Web UI 由 `client.js`（侧边栏入口和面板）与需要认证的 Host 状态接口组成，凭据写入委托给 DSH 的 `credentials` Remote；自动化测试不覆盖浏览器中的视觉渲染和凭据表单交互，升级后请在运行中的 DSH Web UI 里检查实际显示和表单操作。
- 本环境没有可用的腾讯云引导凭据和角色，**未实际执行 STS AssumeRole 或真实腾讯云 API 调用**。已用腾讯云官方 Node SDK 对 TC3 签名做对照，并通过固定版本 `mcp-server-cvm` 的 uv/Python 环境验证 token 兼容钩子；角色信任、CAM 权限、真实连接与到期刷新仍需在你的账号中验证。写操作会作用于真实账号并可能计费。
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
