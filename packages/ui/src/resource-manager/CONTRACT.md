# 资源管理器

Host 的 `processResourceSampler` 读取本机进程表，按最近已知祖先划分基础服务、任务进程与插件。
Main 合并 Electron 指标与 Host 回报，UI 通过注入的查询/启停接口展示同一份快照。

- Desktop 的 Main 窗口入口负责原生底色，独立 renderer 入口接入 preload、字体和当前主题。
  持久化选择来自主窗口；资源管理器只读取偏好，在存储或系统配色变化时更新自己的文档。
- Agent 根属于基础服务，非插件后代属于任务进程；已知 MCP 根及其后代保持插件分类。
- 分类仅影响分组；ZCode 总量包含全部进程，每个 PID 只计一次。
- UI 不启动 Agent、不查询 OS 进程表，不按命令名或 task/session 推断归属。
- UI 仅在可见、未暂停的 CPU 或内存页请求采样。手动暂停属于当前窗口；Main/Host 负责启停和取消，停止前的迟到结果不得替换最后一帧。
- 资源管理器只在 Desktop 提供，不改变远端或手机的业务消息交付。

完整口径与验收见 [资源管理器 spec](../../../../docs/electron/resource-manager.md)。
