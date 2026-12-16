# STS 临时凭据：可行性研究与插件实现

研究日期：2026-12-16。本文记录 `dsh-tencentcloud-mcp` 0.4.0 的安全改进依据。腾讯云文档和上游包行为可能变化，升级依赖时应重新核对。

## 1. 结论

**对本地 DSH 插件而言，STS 方案可行，但不能把“改成 STS”理解为彻底消除了长期密钥。**

- 腾讯云明确不建议创建或使用主账号访问密钥；主账号密钥拥有账户全部资源的完全控制权，泄露后不能快速收回。应使用 CAM 子用户、角色和最小权限。
- `AssumeRole` 可以返回带 `Token` 的短期凭证，支持用永久密钥或临时密钥调用；官方建议不要使用主账号永久密钥调用，临时凭证应在有效期内复用。
- 本地桌面进程没有天然的工作负载身份。自动扮演角色仍需一个**引导身份**（bootstrap）。本实现保留 DSH 凭据库中的 `SecretId`/`SecretKey` 引用作为引导凭据，但只在 Host 内用于调用 `sts:AssumeRole`，不再直接传给 MCP 子进程。角色凭据会过期并自动刷新，但若引导凭据仍是主账号密钥，主账号密钥的风险仍然存在。
- 更彻底的无长期密钥路线是 SAML/OIDC/企业 SSO 或云端工作负载身份。它们需要身份提供商和相应配置，本插件没有实现交互式登录；对本地桌面使用，推荐的现实方案是“**仅能 `sts:AssumeRole` 的专用编程 CAM 子用户 + 最小权限角色 + 短期角色凭据**”。

来源：

- 用户提供的 STS 产品介绍：<https://cloud.tencent.com/document/product/1312/48169>（当前内容为“产品概述”）
- [CAM 安全实践教程](https://cloud.tencent.com/document/product/598/10592)：不要为主账号创建访问密钥；最小权限；开启 MFA、定期轮换。
- [访问密钥轮转安全建议](https://cloud.tencent.com/document/product/598/123925)：强烈建议不创建/使用主账号密钥；程序子账号与人员子账号分离；子账号密钥至少 90 天轮转。
- [STS 产品优势](https://cloud.tencent.com/document/product/1312/48170)：避免在应用中嵌入长期证书；临时密钥有效期受限。
- [AssumeRole API](https://cloud.tencent.com/document/product/1312/48197)：返回 `TmpSecretId`、`TmpSecretKey`、`Token`；默认 7200 秒、最长 43200 秒；支持永久或临时密钥调用；官方建议不要使用主账号永久密钥。
- [GetFederationToken API](https://cloud.tencent.com/document/product/1312/48195)：仅支持永久密钥调用，且需要每次显式传入 Policy；更适合集中代理分发临时权限，未作为本插件首选。

## 2. 上游 MCP 服务的真实支持情况

“凭据里有 token”与“官方 MCP 服务会把 token 写入请求”是两件事。核对插件固定的版本后：

| 服务 | 固定版本 | 上游是否读取临时 Token | 本插件处理 |
|---|---|---|---|
| CVM | `mcp-server-cvm==0.1.12` | 否。`client.py`、`run_instances.py` 只传前两个参数给 `Credential(secret_id, secret_key)` | 兼容钩子把 `TENCENTCLOUD_TOKEN` 补作第三个参数 |
| TAT | `mcp-server-tat==0.1.5` | 否。只把 SecretId/SecretKey 传入 `Credential` | 同上 |
| AS | `mcp-server-as==0.1.1` | 否。只把 SecretId/SecretKey 传入 `Credential` | 同上 |
| Lighthouse | `lighthouse-mcp-server@1.0.0` | 是。读取 `TENCENTCLOUD_SESSIONTOKEN` 或 `TENCENTCLOUD_TOKEN` | 传入 `TENCENTCLOUD_TOKEN`；本机未安装 `npx`，未在本机做实网验证 |
| COS | `cos-mcp@1.1.1` | 否。只把 `SecretId`、`SecretKey` 等有限字段交给 COS SDK，未转发 `SecurityToken` | STS 模式下明确跳过并返回 `stsUnsupported`，不以不完整凭据启动 |

Python MCP 服务使用的 `tencentcloud-sdk-python-common==3.0.1356` 中，`Credential.__init__(secret_id, secret_key, token=None)` 只有显式收到 `token` 才会随请求发送，不会自动读取环境变量。因此仅在环境里增加 `TENCENTCLOUD_TOKEN` 对这三个服务不够。

### 兼容钩子

`lib/python-sts/sitecustomize.py` 是随插件发布、可审计的兼容代码。只在 STS 模式为 CVM、TAT、AS 的子进程设置 `PYTHONPATH=<插件>/lib/python-sts/`，从而让 uv 管理的 Python 启动时导入它：

1. 仅当官方 SDK 的 `Credential` 调用没有显式传 `token` 时，才读取 `TENCENTCLOUD_TOKEN`。
2. 已显式传入的 token 保持不变；静态凭据模式完全不加该环境变量。
3. 不修改 TLS、不拦截网络、不记录凭据。

这是针对固定上游版本的兼容层。后续升级上游包时，应确认上游已原生转发 token，然后移除该钩子。

## 3. 插件实现

### 3.1 配置

`stsRoleArn` 为空（默认）时保留原有静态模式。设置后启用 STS AssumeRole：

| 字段 | 默认值 | 约束/说明 |
|---|---|---|
| `stsRoleArn` | `""` | 要扮演的 CAM 角色 ARN；非空即启用 STS |
| `stsRoleSessionName` | `dsh-tencentcloud-mcp` | 2–128 字符，符合 `[\w+=,.@_-]` |
| `stsDurationSeconds` | `3600` | 整数，900–43200 秒；角色最大会话时间也要允许该值 |
| `stsRefreshBeforeSeconds` | `300` | 整数，至少 30 秒且小于 `stsDurationSeconds` |

`secretIdRef` / `secretKeyRef` 在 STS 模式下仅代表引导身份，默认仍为 `TENCENTCLOUD_SECRET_ID`、`TENCENTCLOUD_SECRET_KEY`。建议使用只被授予 `sts:AssumeRole`（且被角色信任策略允许扮演）的专用编程 CAM 子用户，绝不使用主账号密钥。

### 3.2 凭据流

1. Host 插件从 DSH `credentials` 服务解析引导 SecretId/SecretKey，仅保存在内存。
2. `lib/sts.js` 使用 Node 内置 `crypto` 构造 TC3-HMAC-SHA256 签名，向固定域名 `sts.tencentcloudapi.com` POST `AssumeRole`。签名实现已与官方 `tencentcloud-sdk-nodejs-common` 4.1.220 的同输入输出比对一致。
3. 把返回的临时三元组写入 DSH 凭据库中插件专用的引用：
   - `TENCENTCLOUD_MCP_STS_TMP_SECRET_ID`
   - `TENCENTCLOUD_MCP_STS_TMP_SECRET_KEY`
   - `TENCENTCLOUD_MCP_STS_TOKEN`
4. MCP 注册配置只包含 `${credential:...}` 模板。DSH MCP 客户端负责解析、在凭据引用更新时重建连接、并在诊断中脱敏。引导引用不会出现在子进程环境。
5. CVM/TAT/AS 获得临时引用模板 + `TENCENTCLOUD_TOKEN` + 兼容钩子路径；Lighthouse 获得临时引用模板 + `TENCENTCLOUD_TOKEN`；COS 被跳过。

### 3.3 缓存与刷新

- 默认每个临时凭证请求 3600 秒有效期，在到期前 300 秒刷新；实际到期时间以 STS 返回为准。
- 刷新前保留仍有效的旧三元组。只有成功拿到新三元组后才先移除旧引用、再发布新引用，避免混用两套 ID/Key/Token。DSH MCP 客户端会观察到引用变化并重建连接。
- 刷新失败时状态变为 `error`，保留尚未过期的旧凭证，每 30 秒重试；过期后清除派生引用。
- 引导凭据缺失时状态为 `waiting-credentials`，不调用网络；通过 Web UI 或凭据库保存/轮换引导凭据后会重新尝试。
- 插件启动时会先清理上一次可能遗留的派生临时引用。插件停用/卸载时停止定时器和进行中的请求；由于 DSH `credentials` 的写入是持久化的，已写入的短期派生引用不会主动删除，而是等到过期或被下次激活替换。它们最长只有所配置的会话时长，默认 1 小时。
- Host 仅向固定 TLS 域名发送 STS 请求，请求超时 15 秒。错误只保留有限的 API 错误码/描述或通用网络描述，不包含引导 SecretKey、临时 SecretKey 或 Token。

### 3.4 状态与 Web UI

`tencentcloud_status` 和 `GET /api/tencentcloud-mcp/status` 新增非敏感 `sts` 快照：启用状态、角色 ARN、会话名、状态（`idle`/`waiting-credentials`/`requesting`/`active`/`error`）、到期时间、最近刷新时间、最近错误。不会包含任何引导或临时凭据值。

Web UI 在 STS 模式下把输入项标为“引导凭据”，提示只应由专用 CAM 子用户使用，并显示 STS 状态、角色 ARN、过期时间、最近刷新时间及最后错误。临时凭据不可在面板中读取或编辑；面板仍只用 DSH 自带 `credentials` Remote 保存引导凭据。

## 4. 威胁模型与剩余风险

| 风险 | 改进后的情况 |
|---|---|
| MCP 子进程或诊断泄漏引导永久密钥 | STS 模式下子进程只拿临时模板；引导密钥不进入子进程 env/argv、插件配置或状态。但引导密钥仍在 DSH 本地凭据库中。 |
| 临时凭据泄漏 | 只在该角色和请求的会话时长内有效；默认请求 1 小时，可在配置范围内缩短。MCP 子进程运行期间仍能在权限内使用它。 |
| 使用主账号密钥作为引导 | 风险没有消失。插件无法判断密钥属于主账号还是子用户；必须由操作者改用专用低权限子用户并禁用/删除原主账号密钥。 |
| 角色权限过大 | 插件不会自动附加缩权会话策略；需在 CAM 角色及其权限策略中按需最小授权。 |
| 本机 DSH 凭据库被窃取 | 攻击者可读取引导密钥和仍在有效期内的临时派生值。应保护本机账户与文件权限、不用 root 密钥、缩短会话时长、定期轮换和审计。 |
| 恶意或失陷的上游 MCP 包 | 子进程只能拿到临时角色凭据；但若其可写 DSH 凭据库或代码补丁被供应链篡改，仍可能尝试读取引导凭据。固定版本和人工审核上游变更仍然重要。 |
| COS 仍使用静态密钥 | STS 模式明确跳过 COS，不给出“已支持”的假象。COS 用户现阶段若要继续使用，需单独的静态模式 profile 并严格限制该 CAM 用户的 COS 权限，同时注意长期密钥风险。 |
| 无长期密钥 | 本插件未实现 SAML/OIDC/企业 SSO 或外部代理；若合规要求不得落盘任何长期 API 密钥，应采用腾讯云支持的身份联合/工作负载身份方案或由外部受控代理签发短期凭据。 |

## 5. 验证情况

- 单元测试覆盖 TC3 签名（与官方 Node SDK 固定向量一致）、响应解析与错误、STS 管理器缓存/提前刷新/重试/过期清理/引导凭据变化/不泄漏到状态、服务定义中的派生引用与环境变量、COS `stsUnsupported` 跳过、Web UI 中英文字典一致性。
- 在 Windows、DSH `0.3.0-rc.3`、内置 Node `24.22.3` 上 `npm run check` 与 `npm test` 通过。
- 使用固定版本 `mcp-server-cvm==0.1.12` 与兼容钩子，在 uv 管理的 Python 环境中验证：未显式传 token 时会补上 `TENCENTCLOUD_TOKEN`，显式 token 不被覆盖，CVM 客户端模块使用修补后的 `Credential`。
- 由于没有提供可用的腾讯云角色和引导凭据，**没有实际调用 STS AssumeRole 或真实腾讯云资源 API**。角色配置、CAM 权限、角色信任策略和真实连接仍需在用户账号中验证。

## 6. 启用步骤（概览）

1. 在腾讯云 CAM 创建最小权限的角色，例如只允许需要的 CVM/TAT/Lighthouse/AS 查询（写操作按需另行授权）；缩短最大会话时间或使用插件默认 3600 秒。
2. 新建仅用于本插件的**编程访问 CAM 子用户**，只授予对该角色调用 `sts:AssumeRole` 的权限，并让角色信任策略允许该子用户扮演。不要授予其云资源管理权限，更不要使用主账号密钥。
3. 在 DSH 的 Tencent Cloud 面板或凭据库保存该子用户的 SecretId/SecretKey；目标是删除原来使用的主账号密钥。
4. 在 desktop/web profile 的 `cordis.patch.yml` 中为 `tencentcloud-mcp` 设置 `stsRoleArn`，保持 `enableCos: false`，并设置与角色最大会话时间兼容的 `stsDurationSeconds`。
5. 重载插件后调用 `tencentcloud_status`，应显示 `Credential mode: STS AssumeRole`，以及 `active`、过期时间和各 MCP 服务连接状态。不要向聊天或日志粘贴任何 SecretKey 或 Token。

配置示例见 [README.zh.md](../README.zh.md#sts-临时凭证推荐)。
