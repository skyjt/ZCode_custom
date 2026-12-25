# Buddy 代开的项目会话

[主方案](./local-bot-tasks.md)中的项目会话经原 App Control 创建，调用方必须是本机 Host 认证的 Buddy 主会话。模型只提交目标项目、要求、模型选择和 requestId。普通会话和用户手动建立的同名会话不受影响。

```mermaid
sequenceDiagram
  participant B as Buddy 主根
  participant H as Host 与项目仓库
  participant C as 目标 CLI
  participant V as 侧栏与正文
  B->>H: CreateSession 或 ForkSession
  H->>H: 核对连接、根会话、目标项目及原请求回执
  H->>C: 注入可信来源的 V4 命令
  C->>C: 校验来源，原子提交首条输入或分叉
  C-->>H: operation 或分叉回执
  H-->>B: 分开报告创建和输入接纳
  C-->>V: 桌面连续流或手机可重放流
  B->>H: WaitSessions、ReadSession 或 SendToSession
  H->>C: 复验发起者、目标归属和连接
```

- 项目仓库仍是目录及创建回执的唯一所有者。使用已有 workspaceIdentity 或 workspacePath、clientId、commandId 查出并复用首次预留的 sessionId。请求重放不改工作目录或归属。任务 ID 由 Host 生成，包含发起主会话身份和独立随机 ID。由 Buddy 发起的分叉由 CLI 在原子分叉提交时生成同类标识，旧任务无迁移。
- Host 内部来源标记无法由普通 RPC 参数构造。只有支持 buddyDelegation 的 CLI 能收到带 buddyOwnerSessionId 的命令。目标 CLI 在输入账本和执行前校验命令及来源是否匹配。旧 CLI 缺失能力时不创建无标识的工作。投递结果不明时沿现有 operation 查证，不重新提交新请求。
- 会话内容只接受原 Buddy 主根的首条指令、追加要求、停止和再次代开分叉。普通用户、插件、其他会话、错误主根均不能直接写入、修改排队消息、重试或回滚。原生权限决策可经过现有审批入口，不能作为文本输入。主根权限不下放给代开会话。Buddy 下的只读子 Agent 禁止文件回滚，普通项目已有子 Agent 规则保留。
- 验收包含普通同名会话、新建与重放、失配来源、标志伪造、插件及旧输入入口、分叉、工作完成后继续跟进、手动输入和回滚拒绝、真实 CLI 入库及命令拒绝后正文不变。
