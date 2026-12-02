# aibuddy7se 内网精简

## Win7 默认白色界面

首次打开工作区、设置、资源管理器和关于窗口时使用白色主背景，侧栏和边框继续区分区域。
首次读取偏好不写入默认值。已有或随旧版迁移的浅色、深色与跟随系统选择优先，包含旧的
`light` / `dark` 取值。手动选择经原 store 保存和广播，资源管理器只读取该偏好。
Win7 的默认选择独立于操作系统配色，现代 Desktop/Web 沿用原默认值。

```mermaid
flowchart LR
  storage["已迁移的本地偏好"] --> paint["首屏配色"]
  storage --> store["主窗口主题 store"]
  store -->|用户选择| storage
  store -->|原 IPC| native["原生窗口与关于窗口"]
  storage -->|变更通知| resource["资源管理器"]
```

首页将 Logo 和版本说明放在同一组，给小窗口的输入框留出空间。收窄会话区时，问候语继续
按可用宽度调整字号，测量文字不占用横向滚动空间。未配置模型时，按钮直接命名其目标
“模型设置”，允许提示换行。关于窗口的确认键有可见的键盘焦点。
成包 GUI 从没有主题键的档案验证白色工作区和关于窗口，点击横幅进入模型设置，并检查
深浅色代码预览、资源管理器随主窗口切换、已选主题重载，以及旧偏好迁移。

内网版由离线安装器更新。通用设置隐藏预览更新和自动下载安装开关，设置搜索同步排除
这两项以及本版已隐藏的手机推送和入门引导。旧配置值予以保留。硬件加速、通知和本地
诊断等可用设置仍然可以访问，现代版继续按原平台条件展示。

### 2026-11-20 浏览器验收

同机 Chromium 将系统设为深色，以无主题键的档案打开资源管理器。旧版背景为 `#161616`，
新版为 `#ffffff`。六组首屏检查在加载应用模块前读取实际启动页的背景，覆盖无偏好、
无效值、旧版浅色和深色取值，以及跟随系统的两种配色。还验证了存储不可读时的首次显示、
运行中切换和关闭浏览器后重新打开时恢复偏好。

用同一套中英文文案、360 / 640 / 1024 CSS 像素视口和两种主题比较首页真实组件。360 像素
宽的中文页面中，Logo、版本与问候语的总高度从 188 降至 136 像素，缺模型提示可完整换行。
新版本说明的文字对比度在浅色下为 6.69∶1，在深色下为 5.04∶1。12 组新版组合均无横向
溢出，按 Enter 可触发“模型设置”。已有的桌面及手机问候语浏览器验收加入横向滚动断言后，
修复前 8 项均失败，修复后 8 项全部通过。复跑入口为
`node --test packages/ui/test/browser/manual-review/pending/draft-greeting-layout.test.mjs`。

中英文通用设置和搜索的真实组件对照也已通过。旧内网版显示两个无效更新开关，搜索可命中
四个对应本版隐藏或禁用的目标。新版四个目标在设置和搜索中均不可见，硬件加速和本地通知
仍可访问。同样的场景在现代 Desktop 上保留四个目标，现代 Web 保留其入门引导入口。

### 2026-11-20 Windows 成包验收

Windows Server 2022 用提交 `4ec72e452a563b7b442bd23cbd7094e94630f39a` 运行成包应用。
没有主题键时，工作区主画布与关于窗口的实测背景均为 `rgb(255, 255, 255)`。点击缺模型
提示中的“模型设置”可进入添加提供商页面。设置搜索与实际设置行通过正反例检查。
保存深色后重载可恢复，旧主题键会在页面启动前迁移，新旧键冲突时采用现有选择。
从帮助菜单打开的独立资源管理器读到迁移的深色，切回浅色后窗口即时变白。
[Windows 验收日志](https://github.com/skyjt/ZCode_custom/actions/runs/44662878070/job/136045118453)

已逐张查看 15 张成包截图。首次白色首页见 `workspace-default.png`，中文版通用设置见
`startup.png`，独立窗口见 `about.png`、`resource-manager-light.png`。两张代码预览图
分别显示浅色和深色为活动主题。原始自测内容由中英文开发工具截图和 JSON 报告记录。
[截图与诊断](https://github.com/skyjt/ZCode_custom/actions/runs/44662878070/artifacts/14597657027)

## Feature Summary / 已确认边界

用户确认「清理一下，这些没用，我内网」。只对 Win7 特别版生效；改动层为 presentation、validation、option-source、commit-effect，沿用 `ZCODE_WIN7_EDITION`，Agent 通过启动环境继承同一版本事实。现代 Desktop/Web 保持原功能。不是全网防火墙：自定义模型、MCP、内网 SSH、用户主动配置的源及浏览器操作仍按原权限工作。

- 启动直接进入本地工作区，不展示登录/职业营销引导，不恢复云账号，不注册登录轮询或账号过期弹窗。没有模型时从既有模型设置添加自定义 API。
- 移除登录/退出、账号头像、套餐/用量/升级/奖励/高速权益、营销投放、在线反馈/推广、云端手机连接/推送、云端分享等入口；本地主题/语言/缩放/设置与诊断仍保留。
- 模型设置保留已保存的普通 API Provider 和自定义 Provider/模型编辑、连通性检查；隐藏账号套餐产品。保留旧会话、凭据与配置文件，不删除用户数据，不重置模型选择。
- 停止产品自有云配置、内置模型目录下载、营销/账号刷新、官方插件目录后台刷新和不必要的统计采样。内置离线插件及本地插件管理、手动配置的源继续工作。
- 不卸载现有运行依赖、不改变 Agent/Host、workspaceIdentity、owner/lease、队列、取消、权限及历史恢复语义。

## UI Surface Matrix / owners

| 场景            | 入口/共享实现                                                     | owner / 默认来源                     | Win7 gating 与提交落点                                         | 隔离边界                               |
| --------------- | ----------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------- | -------------------------------------- |
| 启动/旧账号升级 | Root、OAuth effects、provider availability guard                  | 原 Store 与 Root 启动协调            | 不执行云账号恢复，正常恢复 workspace；本地 Provider owner 不变 | 不删除凭据和历史，不绕过文件/工具权限  |
| 侧栏/设置底栏   | WorkspaceSidebarFooter                                            | 原主题/语言 store                    | 偏好菜单保留；账号/套餐/奖励/手机入口不挂载                    | 两处共享 UI 一起处理                   |
| 模型设置        | ModelProviderSection、navigation、既有 Provider facade            | 原 Provider Config/Registry          | 过滤账号产品，保留普通 API 编辑和选择                          | 不覆盖已有 API URL/Key/模型            |
| 插件            | 插件管理、CLI discovery/marketplace                               | CLI installed state/本地 marketplace | 使用内置目录；不自动拉公网官方目录                             | 内置离线技能仍就绪，手动本地源仍可安装 |
| 公网功能        | client config、builtin download、Main rollout/telemetry、营销服务 | 各既有网络 owner                     | 在发起请求前停用；UI 无无效入口                                | 不通过重试或吞网络错误伪装离线支持     |

## Shared And Divergent Behavior / 关系

必须检查：Root → OAuth/模型恢复，Footer → 使用量 hooks，设置 → Provider 导航，Main → 云配置/监控，Provider runtime → builtin downloader，插件 UI → CLI discovery。共享按钮只负责展示，底层请求 owner 也停用。应检查：帮助/分享、侧栏营销、高速卡、旧持久化导航意图。仅保持不变量：会话连续流、手机 replayable 协议实现、SSH/本地文件、凭据保护。现代构建仅校验默认分支，不删除现代版模块。

```mermaid
sequenceDiagram
  participant Build as Win7 构建/启动环境
  participant Root as Root（启动与展示）
  participant Host as 既有 Host 服务
  participant Agent as Agent/Provider/插件 owner
  Build->>Root: Win7 版本事实
  Build->>Host: 同一版本事实
  Host->>Agent: 继承启动环境
  Root->>Root: 跳过云账号流程，恢复工作区
  Root->>Host: 读取本地 Provider、配置和插件
  Host->>Agent: 正常本地运行/用户显式模型请求
  Note over Host,Agent: 自有云配置/官方目录刷新在请求前停用
```

## Codegraph Evidence / 图谱与待确认项

当前未提供 Codegraph 工具；使用精确 rg 调用点、现有 spec 与架构 context，展开两层。seeds 为 Root/useRootOAuthEffects、WorkspaceSidebarFooter、ModelProviderSection/useModelProviderNavigation、createClientConfigService、downloadZCodeBuiltinRelease、plugin-discovery-port、Desktop Main。原 aibuddy7se 节点只声明品牌/自测，补充本次内网边界；无状态 owner 迁移。UI/desktop/services 根是未管理旧模块，现有文件原地修改，不宣称架构检查覆盖所有运行语义。

无阻塞问题：保留用户主动配置的网络能力是内网模型/SSH 可用的必要条件。无需追加功能或让用户重确认范围。真实内网 API 和 Win7 硬件仍由用户环境验收。

## Case Planning / 验收矩阵

| ID    | 设置 → 动作 → 断言                                                                                         | 状态                                                                                       |
| ----- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| IN-01 | 全新离线包 → 启动 → 无登录/跳过按钮、无职业引导，进入工作区                                                | 通过：断网成包直接工作区，登录/引导元素计数为 0                                            |
| IN-02 | 工作区/设置 → 偏好菜单 → 主题/语言可用，无账号/奖励/云手机入口                                             | 通过：两处共享偏好菜单保留；账号/奖励、使用量/分享和手机推送入口断言                       |
| IN-03 | 模型设置 → 添加自定义 API → 可编辑地址、模型，重新加载后保留；无套餐推广                                   | 通过：编辑虚构 API/Key/模型并重新加载后核对；未发真实模型请求                              |
| IN-04 | 打开插件管理 → 内置离线技能仍列出，无官方目录自动联网                                                      | CLI 与成包六个离线技能加载通过；插件管理界面未逐项点击                                     |
| IN-05 | 启动/设置/空闲 → 云配置与目录读取 → 本地缺省结果，官方目录回归的请求计数为 0，断网启动无原公网配置失败日志 | 通过：CLI 官方源请求计数为 0；编译入口探针 0 网络/凭据读取；断网日志不再出现原公网配置失败 |
| IN-06 | 已保存普通 Provider/会话 → 升级启动 → 配置与历史不删除                                                     | 路径不变与不删除数据的工程断言通过；已有数据的完整升级/重启未验证                          |
| IN-07 | 现代构建 → 默认行为 → 原账号功能分支保留，类型/架构通过                                                    | 默认分支 CLI 回归、全局类型与架构通过；未另打现代平台安装包                                |
| IN-08 | 内网版 → 自测 → 12 项结果正常，Python/Office/终端/SSH 工具可加载                                           | 通过：Windows Server 2022 自测 10 通过/0 失败/1 提示/1 未测试，3066 ms；非 Win7 真机       |

维度只覆盖新安装/既有配置、Win7/现代、工作区/设置、产品后台请求/显式用户网络。剪枝：公网账号登录/购买/奖励成功流在内网版不可达；不创建账号替身、不伪造模型成功。E2E 沿用 Win7 app-smoke，先改断言再实现；CLI 改动补所属包回归。无模型真实凭据；需要模型验收时使用本机虚构响应。未执行的验收保持 planned，不把静态检查当真机通过。

## 本地验证记录（2026-11-12）

- `pnpm typecheck` 通过；`pnpm lint` 为 0 错误、538 条存量告警；架构检查 0 违规；改动文件格式检查通过。
- Win7 工程回归 6/6，CLI discovery 5/5、官方 marketplace 8/8。真实本机 HTTP fixture 确认 Win7 同时跳过两个官方源，显式个人源仍可请求；默认版本原更新用例继续通过。
- 修改 UI 文件的无忽略 Hooks 专项扫描 22 条，与 HEAD 对照无新增、无调用顺序诊断。scope token 的依赖承担身份失效语义；现有对象/成员和日志依赖告警未扩大修改。营销、账号、套餐和 onboarding 的旧回调在 Win7 不挂载或不执行；保留默认版原逻辑，不为本次清理改写异步 owner。
- 成包 UI 验收沿用固定虚构 API 地址/Key/模型，只编辑和重新加载，不调用真实模型。完整应用升级和重启保持路径的行为仍需用户环境验证。

## 成品验收（2026-11-12）

代码提交 `3087bf168fdeac1346942fd3e2d008ebeaf412da`；[Windows CI 43159673571](https://github.com/skyjt/ZCode_custom/actions/runs/43159673571) 全部步骤通过。防火墙 Domain/Private/Public 全部启用并阻断成品出站后执行 app-smoke；人工查看了模型配置、亮色/暗色自测截图。旧版云配置、营销、场景推荐、套餐折扣失败日志在本次启动日志中未出现；这不是对任意用户配置的网络防火墙保证。

成品 Agent 迁移、SQLite/WinPTY/凭据、原生导入筛查、Python 文档操作、SSH/SFTP fixture 和六个离线技能检查通过。日志仍有旧版已有的启动早期 Agent 未就绪/重载关闭订阅诊断，未把本次结果表述为“零错误日志”。真实模型回答与工具调用、Win7 硬件、真实内网 SSH、已有数据的完整升级/重启仍未覆盖。

- 安装器：`aibuddy7se-3.18.0-win7-intranet-x64.exe`，253178907 字节。
- SHA-256：`40a1735ec45b7b4e4778334d035a189f8f3dd420b558361ce589adc805b80b92`。
- 安装器 artifact `13917962802`；诊断 artifact `13918431341`，GitHub 保留期 14 天。
- 本地验证记录与截图：`.cache/win7-review-20261112/aibuddy-intranet-validation.json`、`intranet-*.png`。

### 2026-12-02 Windows 构建复现与自检界面

- Windows runner 安装固定锁文件时把包文件复制到工作区。TypeScript 应能从实际带扩展名的包路径解析 Node 声明。工程、类型检查、成包和 GUI 验收仍须逐项执行。
- 系统自检首次显示全量结果。用户可切换到「需关注」只查看警告、失败和未测项。汇总旁可以导出完整的同一份报告。仅结果摘要和保存状态作辅助技术播报。
