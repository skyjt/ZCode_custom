# Host 会话订阅资源

## 生命周期

窗口 Host 进程会跨会话复用。服务只为**实际注册监听者**的键持有事件分发器。获取一个
`Event` 函数、向无人监听的键发布消息均不创建条目。最后一个监听者离开时立即释放该键，
之后可复用原 `Event` 函数订阅。旧订阅的迟到或重复释放不能影响新订阅。

- Agent service 分别拥有会话、工作区和插件操作的分发器。会话键复用
  `sessionEventKey`，工作区复用 `resolveWorkspaceKey`，插件使用操作 ID。
- Task service adapter 分别按已有 `taskKey` 和全局 task ID 维护两条事件流。
  同步和异步关闭均注销内存诊断，避免注册表继续引用已关闭的服务。
- 运行时重启或连接切换期间保留所有活跃监听者。服务整体关闭时释放剩余分发器。
  退订不表示会话结束，不丢弃待答复请求、事件序号、运行命令或恢复状态。
- 无持久化迁移，无协议变更。原有错误、重试、连接归属和订阅路由规则保持不变。

```text
桌面 desktop-continuous  ── 实时事件 ───┐
手机 web-remote-replayable ─ 快照及补洞 ─┴─ 同一 Host owner，保持已有序号和投递顺序

取得 Event → 注册监听者 → 按键取得或创建分发器 → 投递 live，并按原逻辑补投待处理请求
                         ↓ 最后一个监听者退订
       原 Event 可再次注册 ← 仅删除同一实例的键，释放该分发器
```

发布按开始时的监听者集合转发。回调内退订并重订不重复接收当前广播。未完成的
`session/subscribe` 在退订后仍按原取消标记忽略迟到结果，单个订阅的重试、回放和缓冲相互隔离。

## 验收

执行 `node --import tsx --test packages/services/test/hostSessionResources.test.ts`。覆盖批量不同
会话订阅后释放、同键多监听者、复用事件函数、工作区身份隔离、重启期间保留监听、
发布时重入、服务关闭和两种任务投递模式。以服务已有内存诊断计数和实际投递结果为准，
不以特定 GC 时机或进程 RSS 下降作为通过条件。

## 主进程的任务镜像

旧版远程任务镜像由 `TaskRealtimeBus` 按工作区、任务、运行 ID 保存临时重放批次。
只有本次运行的 owner 持有有效 lease 时，后来加入的窗口才需要这些批次。
远程发送端在 `finally` 释放 lease，可能没有收到 `task_complete` 或 `task_error`。
释放镜像不表示底层会话已结束，主进程不能伪造终态或销毁 CLI 会话。

```text
owner 取得 lease → 发布镜像 → 在途批次 + 活跃运行的重放记录
                          ├─ 新 Host 注册 → 重放已发送批次，缺口沿用快照修复
                          ├─ observer 离开 → 不影响 owner、其他 Host 或该运行的重放
                          └─ owner 释放或退出 → 发送最后在途批次 → 丢弃重放和 lease
                                                             └─ 仅退出时通知 owner_lost
```

- 只有匹配当前 workspace、task、owner、run 的释放请求才生效。重复或迟到的释放无副作用。
  正常终态仍立即投递并结束该镜像。
- 重放去重按本次 Host 注册实例生效。相同 Host ID 的新进程可重新取得活跃批次。手机 attachment
  断线不注销共享 Host，不清除活跃批次。桌面连续流和手机快照补洞的协议、水位、容量上限均不改变。
- 运行 `node --import tsx --test packages/desktop/test/taskRealtimeBusResources.test.ts` 验证无终态释放、
  退出、过期请求、正常终态、跨工作区隔离和观察者重连。主进程已有 `streamBatches`、`leases`
  计数应回到基线，后来的 Host 不能收到已释放运行的正文。
