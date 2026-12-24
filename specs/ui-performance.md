# 低配置设备界面性能

## 产品规则

- Desktop 与 Web 保留现有功能、主题、语言和键盘操作。优先减少首页加载和持续重绘，不按 CPU 品牌裁剪功能。
- 设置页仅在用户进入设置时加载；空工作区与已有工作区共用同一个延迟入口。加载期间显示本地化状态，失败继续由现有错误边界处理。
- Mermaid 库仅在实际渲染图表时加载；聊天代码块、文件预览和 Streamdown 共用入口。保留 strict 安全配置、主题、预览回调、失败时的源码显示及原有渲染队列。
- 工具、思考、权限和工作流的状态文字改为静态可读文本，去掉持续背景渐变及其强制合成层。状态文案、颜色、进度指示和交互保持不变。
- Agent 执行、模型请求、命令 admission、owner/lease、Desktop continuous 与 Web replayable 链路沿用现有实现。

## 所有者与顺序

设置仍由 Host 的设置服务所有；UI 只延迟加载组件，异步模块由浏览器模块缓存管理。MermaidBlock 继续拥有图表渲染队列及取消后的结果丢弃。

```mermaid
sequenceDiagram
  participant U as 用户
  participant UI as UI
  participant M as 浏览器模块缓存
  participant H as 原有 Host 服务
  U->>UI: 打开设置
  UI->>M: 加载设置组件（首次）
  M-->>UI: 组件就绪
  UI->>H: 沿用设置读取与保存
  U->>UI: 展示 Mermaid 图表
  UI->>UI: 进入现有渲染队列
  UI->>M: 加载 Mermaid（首次）
  M-->>UI: 按当前主题渲染
  UI->>UI: 未取消才应用 SVG
```

## 验收

1. 使用相同构建配置对比修改前后首页静态 JS 体积；未打开设置或图表时不请求对应延迟模块。
2. 隔离数据目录启动桌面，打开设置、切换设置项、返回工作区、再次打开均可用。
3. 浏览器回归覆盖图表延迟加载、明暗主题、连续图表、无效语法回退、取消后旧结果不覆盖新内容，以及窄屏预览。
4. 三类状态文字在明暗主题和 reduced-motion 下均可读、无持续渐变动画；保留操作按钮。
5. 执行类型检查、lint、架构检查及 Desktop/Web 构建。macOS/本地浏览器结果单独报告，UOS 20 实机 CPU、内存和帧率待目标设备验证。

## 已执行验证（2026-09-22）

- 使用 Node 24.14.0、pnpm 10.33.2，同一配置分别构建修改前后 Desktop renderer。首页静态引用的 JS 从 269 个、8,443,058 字节降至 240 个、7,441,135 字节，体积减少 11.87%。该数据衡量构建体积；启动耗时、常驻内存和 UOS 帧率仍需实测。
- `node scripts/ui-performance-smoke.mjs --desktop` 通过。需要已安装 Google Chrome、Electron 及已构建的桌面 out；全部运行数据使用临时目录。
- 浏览器验证了未展示图表时不加载 Mermaid、加载过程中更换图表后保留最新结果、明暗主题实际颜色切换、双击预览、语法错误回退及 390px 窄屏。三类状态文字在明暗主题与 reduced-motion 下均可读、无动画。
- macOS Electron 验证了首页不加载设置模块，首次进入设置才加载，切换设置项、返回工作区和再次打开均正常，模块复用。file:// 下通过 CDP 的实际脚本加载事件验证。
- `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed`、修改文件格式检查、Desktop bundles 与 Web 生产构建通过。Lint 为 0 错误、66 项已有警告（修改前 68 项）。
- 本轮涉及 UI 模块，没有新增依赖或修改 Agent/Host 业务状态。尚未执行 UOS 实机、远程手机连接或真实模型服务性能测试，未发布安装包。

## 4.2 低配设备会话资源预算

- 仅清理可重建的内存副本。会话记录、附件、草稿、排队命令、权限审批和运行中的任务继续由各自的原有所有者管理。前台静置和打开的分屏都属于正在使用，不能按最后一次键盘输入回收。
- 同一渲染窗口内最后一个视图离开后，只保留最近两份无人查看的会话投影，方便在相邻任务间来回切换。最长保留 10 秒。跨工作区共用名额，超过上限从最早离开的投影开始退订。重复打开在保留期内复用，过期后走原有冷开和重连路径。测试环境允许原有更短的保留窗口。
- SessionDataLayer 按连接和 topic 管理原始引用计数，过期、永久删除或连接销毁都取消对应的等待项。释放只作用于创建租约的那一代对象。终止投影立即去掉正文和监听器，网络退订迟到或失败都不能把数据挂回去。
- 任务快照遵循现有单项 256 KiB、总量 2 MiB 和 20 项的缓存预算。超限结果仅交还当前调用方，不在内存中无限累积。持久层只作为带 ETag 的候选，桌面、远程及不同恢复策略仍按原键隔离。工具卡片展开偏好仅保留最近操作过的 512 项，不卸载当前展开中的内容。

```mermaid
sequenceDiagram
  participant P as 会话视图
  participant L as SessionDataLayer
  participant S as 只读投影
  participant H as Host
  P->>L: 释放自己的租约
  alt 仍有视图
    L->>L: 保留订阅
  else 最后一次释放
    L->>L: 加入限量等待队列
    alt 重新打开
      L->>L: 撤销回收并复用原投影
    else 超量或过期
      L->>S: 移出队列并关闭原投影
      S->>H: 只退订原 subscriptionId
      P->>L: 再打开时取得新一代租约
      L->>H: 按原桌面或手机链路订阅
    end
  end
```

验收使用隔离的合成会话，比较连续切换、等待和重开的堆内存、主线程耗时及正文显示时间。回归覆盖多视图共享、过期重开、旧租约迟到、后台任务及大快照。测量中的主动 GC 只用于测试，不加入应用运行路径。

Shiki 高亮只缓存最近 64 份结果，同时限制总行及 token 数为 32,768、源码总长度为 512 Ki 个 UTF-16 单元。超大结果照常展示。按完整源码、语言和主题区分，同一时刻的相同请求只计算一次。性能计数复用现有本地内存诊断，不能记录消息内容。

Linux 可用 `python3 scripts/monitor-aibuddy-linux.py` 独立采样，默认每 10 秒一次，60 次后退出，Ctrl+C 提前结束。仅查看当前用户的 AIbuddy 桌面进程树（含运行中的终端和工具）。只在终端输出时间、进程数、区间 CPU 及内存，不读取命令参数、会话日志或对话内容，不联网。CPU 按一个逻辑核 100% 计，仅累计两个采样点间持续存在的进程。RSS 求和会重复计算共享页，`--pss` 额外读取 Linux 的 smaps_rollup 以按比例分摊共享页，权限不足时留空。可分别在刚打开、连续切换和闲置三分钟后对比。无需在后台常驻监测。

### 复测方法

- `pnpm exec tsx --tsconfig packages/ui/tsconfig.json --test scripts/test/session-memory.test.mjs` 覆盖界面的保留上限、同名任务、断线退订、分屏、代码高亮与快照。使用模拟时钟，不需要等待两分钟。
- `node --import tsx --test packages/desktop/test/taskRealtimeBusResources.test.ts packages/services/test/hostSessionResources.test.ts` 覆盖 Host 的事件释放和主进程镜像。
- 构建 CLI 和桌面安装包后运行 `node --import tsx scripts/session-performance-smoke.mjs <桌面可执行文件>`。Linux 无桌面时在命令前加 `xvfb-run -a`。脚本生成八个带工具记录的历史任务，切换并检查显示内容。每次采样记录 GC 前后的界面 JS 堆、节点数、事件监听数及主线程累计任务时间。等待后重开原会话并检查未发送草稿。堆大小只覆盖渲染器，不代表整机内存。追加 `--wait-for-idle` 时，保留第八个会话在前台，空闲满 200 秒后读取本轮合成目录的 CLI 事件。要求前七个会话均已自动释放且当前会话未释放，同时检查同一工作区只创建一个 Sites MCP 连接，然后验证冷开正文和草稿。
- [CLI 回收策略](../docs/session-idle-deactivation.md)、[Host 订阅释放](host-session-resources.md) 和[长对话回放](long-conversation-performance.md) 各自说明了运行保护及测试边界。
