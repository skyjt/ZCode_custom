# 本机项目完全访问设置

Linux x64 本机 X11 用户在设置页明确同意风险后，可将完全访问设为某个项目的默认值。主进程的桌面命令处理器是唯一写入者。它通过已有平台服务和 IPC 传递实际布尔状态，只接受桌面应用主框架。拒绝远程、非 X11、非本机显示、无效请求和非目录工作区，不接受来自项目的权限文件。设置只影响当前用户。

```mermaid
sequenceDiagram
  participant U as 电脑控制页面
  participant D as 桌面主进程
  participant F as 用户目录
  participant M as 本地桌面工具
  U->>D: GetUosFullAccess 及工作区
  D->>F: 读取并验证当前用户私有标记
  D-->>U: 是否生效
  U->>U: 首次开启显示风险，用户明确确认
  U->>D: SetUosFullAccess 及工作区和 enabled
  D->>F: 按命令顺序原子替换或删除
  D-->>U: 持久状态
  M->>F: 每次操作前独立校验，缺失或失效则不授予完全访问
```

- `executeDesktopCommand(DesktopCommandIds.GetUosFullAccess, { workspacePath, workspaceIdentity })` 查询，`SetUosFullAccess` 还需布尔 `enabled`。项目身份取 `workspaceIdentity?.trim() || workspacePath`。旧命令的单参数调用保持不变。
- 文件在用户主目录下的 `.aibuddy/uos-full-access` 私有目录。用标准 UTF-8 编码 `JSON.stringify([realpath(workspacePath), identity])` 的 SHA-256 小写十六进制值作文件名，扩展名为 `.json`。内容为 `{version:1,enabled:true,path,identity}`，其中 path 为实际路径。目录权限 0700、文件 0600。拒绝符号链接和非当前用户所有的存储路径。缺失时查询返回 false，关闭时直接删除对应标记。
- 验证多项目、跨用户、远程拒绝、取消或撤销、损坏文件、权限、顺序和重启后的读取。设置页与 Python 工具均按上述格式访问，不传递远程会话授权。

## 维护边界

`desktop-command-ipc` 是桌面进程的命令适配器，依赖 `shared` 的平台协议和工作区身份解析。启动时由 `desktopMainIpcPlatform.ts` 注册。原有命令通过回调交给应用处理器，工作区权限按当前主窗口的本地标签页清单校验。命令所有者和写入路径保持唯一。
