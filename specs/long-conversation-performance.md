# 长会话流式更新与滚动

沿用[聊天虚拟滚动](../docs/ui/chat-virtual-scroll.md)和[工具组展示](../docs/ui/tool-display-rendering.md)的规则。用户阅读较早内容时，尾部思考或正文继续更新。已完成且未变化的工具组无需反复创建文件摘要或重新注册测宽观察器。历史可完整翻阅，分组开合、底部跟随、离底阅读和工具详情内容保持不变。

## 边界

```mermaid
flowchart LR
  D[Desktop continuous] --> P[会话投影]
  W[Web 快照与缺口重放] --> P
  P --> U[不可变消息行与轮次]
  U --> G[工具分组及已有组 key]
  G --> R[摘要与展开的详情]
  R --> T[时间线测高与滚动定位]
```

仅优化 UI 派生。工具组按行顺序及对象引用比较，同一 rowId 的新对象仍须更新。上下文、语言、可见性、分组边界或运行状态改变时重新渲染。旧数据不具备复用条件时沿用完整计算。连续分组的 key 仍由 `useContinuousGroupKeys` 维护，展开状态由 `ConsecutiveSummaryGroup` 维护。保留 `ConversationTimeline` 的虚拟窗口与滚动锚点，不修改投影事实、会话生命周期、订阅、历史分页或协议。

## 验收

- 用 XSG04 生产 React 夹具在桌面和手机宽度、明暗主题下回放 40 个工具组。首组含 120 次文件写入。预热后每次连续更新尾部 40 帧，共三轮。记录脚本耗时、帧间隔和首组重新注册测宽次数，使用相同的浏览器与夹具对比基线。
- 仅尾部变化时，首组保持原 DOM 与展开状态，测宽观察器不重新注册。上滚后更新尾部，阅读位置保持不变。展开详情、动画中反向、相同行号换工具仍能看到新内容与正确统计。
- 历史前插和流式结束时遵循原有滚动测试，手机与桌面仅共享渲染层。浏览器数据不代表特定硬件或远控网络表现。

## 复测

在仓库根目录使用同一 Chromium 和同一夹具连续执行两次。Linux 可设置 `CHROME_EXECUTABLE_PATH` 指向 Chromium。首轮用 Git 中的原始实现替换夹具加载的三个源文件，次轮加载工作区。两轮均在独立临时目录生成各端的 JSON、截图和生产构建。

```sh
artifacts=$(mktemp -d)
fixture=packages/ui/test/browser/manual-review/pending/reasoning-render-performance.test.mjs
AIBUDDY_E2E_ARTIFACT_DIR="$artifacts/before" AIBUDDY_REASONING_BASELINE_REF=84ba52859976225f76da36e2c1e02ff94ccfdfbe node --test "$fixture"
AIBUDDY_E2E_ARTIFACT_DIR="$artifacts/after" node --test "$fixture"
```

在此 Linux 工作区使用 Chromium 156，桌面和手机宽度各测明暗主题。双核组在以上两条命令的 `node --test` 前加入 `taskset -c 0,1`，限制浏览器与测试进程使用两个逻辑核。每版共 12 批，取每批 40 次更新的 `ScriptDuration` 和帧间隔 P95 的中位数。首组重新测宽的计数是四组用例的 `firstGroupMeasurements` 总和。

| 环境          |  每批脚本耗时 |      帧间隔 P95 | 首组重新注册测宽 |
| ------------- | ------------: | --------------: | ---------------: |
| 默认 CPU 分配 | 1460 → 399 ms |  91.7 → 66.7 ms |       479 → 0 次 |
| 两个逻辑核    | 4697 → 444 ms | 341.7 → 50.0 ms |       476 → 0 次 |

工作区另有编译任务，绝对耗时和降幅会随系统负载变化。回归测试以 DOM 身份、分组内容、测宽次数和滚动位置为断言，避免把机器速度作为通过条件。
