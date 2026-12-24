# AIbuddy 4.2.0 源码升级

从 AIbuddy 3.16.0（eddafa6，源自 ZCode 3.14.0 / 872ad96）迁移至 [ZCode 4.2.0](https://github.com/zai-org/ZCode/commit/82a618d43999f50b22115cfba5d602ec2c6b9e8b)。根版本用于桌面和统一发行包。CLI 保留上游独立版本 0.18.4。不安装上游二进制，不发布标签和安装包。

## 保留的产品约束

- [命名与协议](aibuddy-branding.md)、[API 接入](api-only.md)、[内网技能](intranet-skills.md)、[OfficeCLI](officecli-bundling.md)、[低配置性能](ui-performance.md)、[桌面发布](desktop-release.md) 继续适用。原有版本号和验证记录描述当时的产物。新版本仍使用 AIbuddy 身份、图标、命令与数据目录。上游域名、接口、市场 ID、旧插件变量和第三方署名保持兼容。
- 新增模型和远程工作树沿用用户配置。产品 OAuth 不读取、上传、删除或恢复旧凭据。桌面、Web、TUI 均不展示产品账号或订阅入口。独立分享页只按匿名权限读取公开内容，私有内容或已下线回调不得引导登录、跳转到上游安装包或扩大权限。SSH、远程连接和第三方 MCP 继续独立鉴权。
- 没有 AIbuddy 分发源时禁用应用更新和上游远端运行时下载。内网启动不主动下载新增办公工具，优先保留离线插件。OfficeCLI 仍固定 v1.0.152 并校验平台和摘要。
- 同步 4.2.0 的应用、Agent、共享协议、会话控制、插件 API、工具链及测试。沿用上游 schema 迁移入口，只升级当前 AIbuddy 数据目录内的库。失败按原错误返回，不清库、不切换到 ZCode 目录。降级前先退出应用并还原升级前备份，不对已升级的数据库直接使用旧客户端。

## 所有者与验收

```mermaid
sequenceDiagram
  participant UI as Desktop / Web
  participant H as Workspace Host
  participant P as Provider Settings
  participant A as CLI / CommandInbox
  UI->>H: workspaceIdentity + remoteSessionId + 请求标识
  H->>P: 读取或更新个人 API 配置
  H->>A: 校验 owner 和 lease 后提交
  A->>A: 按会话串行接纳与去重
  A-->>H: 按序事件，拒绝过期 run
  H-->>UI: 桌面连续流或移动端快照与缺口重放
```

1. 冷启动、存在旧登录信息、连接自建模型及返回 401 时均保持 API 模式。设置延迟加载，切换项目或重连不重复提交。公开和私有分享分别验证匿名可见与拒绝。
2. 包名、二进制、启动命令、应用标识、图标、协议与插件兼容通过品牌检查。内网六项技能与 OfficeCLI 能发现、禁用和恢复。保留安全的环境过滤。
3. 检查根目录和 CLI 的类型及 lint、架构、关键回归与构建。在隔离目录验证 Web、桌面或命令行。平台安装和 Debian 10 双架构成包验证仍由五平台发布流程执行。记录未覆盖的环境。

## 仓库验证与上游追踪

- 合并保留 AIbuddy 原提交及 ZCode 4.2.0 提交两个父节点。架构快照仅对应上游源文件及机械改名后的内容。对远端执行权限、离线桌面 E2E、匿名分享、套餐折扣和个人 API 路由这五处改写，在架构策略中按文件说明差异。
- 首次推送优先采用上游约定的 `origin/staging`。此仓库只有 `origin/main` 时，按其与当前分支的共同祖先选取工程测试。分支均不可用时继续报错。Linux x64 发布检查须拉取完整历史。
- 帮助配置、模型目录和更新配置均匿名读取。即使旧调用方提供产品令牌加载函数，也不调用该函数。匿名配置在同一页面复用，刷新页面后重新获取。
- 请求头中的 `X-ZCode-*` 与项目凭据的 `clientType` 由外部服务定义。界面和 User-Agent 使用 AIbuddy。可视化插件清单按实际分发的 HTML 和桌面脚本计算摘要，离线文件与导出资源逐字节比对。
