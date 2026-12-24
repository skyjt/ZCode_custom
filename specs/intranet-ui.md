# 内网界面与资源

桌面与 Web 在不通公网时可使用本地代码高亮、Mermaid、公式、内置 Office 查看器、插件商店和草稿推荐。内网部署允许管理员配置帮助地址，用户仍可使用选择的模型、MCP、个人插件源、浏览器和远控地址。界面不自行访问公共目录、营销配置或图片 CDN。显式打开的网页及用户文档内容不在本规则内。

## 边界与行为

- 沿用现有 Shiki、Mermaid、KaTeX 和样式资源的构建路径。Office 预览沿用原面板和本地 MCP 的字体、CMap 与 wasm，不增加下载器、缓存或外部依赖。
- 官方插件是否可用由本地插件目录和共享排除规则决定。界面保留本地浏览、启停、恢复、安装、手动管理个人来源。进入商店不自动刷新目录，旧的公网插件、Sites 固定入口和 WebSearch 开关不再出现。继续展示历史工具结果，保留用户模型配置。
- 插件图标和横幅只使用打包素材或内嵌位图，缺图使用原有回退图形。办公和编程推荐沿用原轮换、关闭及会话操作逻辑，选择本地任务和内置能力，使用本地图标。保留对用户明确指定站点的操作。
- 桌面只读取现有资源路径下的 `config/default.json`，Web 只读取构建时打包的同一文件。默认不带公网链接，缺失、格式无效或对应语言为空时隐藏社区入口。社区地址区分中英文，其余语言使用英文。桌面保留本地反馈配置与界面。旧账号、服务端地址、远端返回不得参与帮助解析。
- 不初始化 ARMS 浏览器监测 SDK。保留进程内错误边界、测试观察和现有本地诊断通道，是否导出由桌面主进程的内网策略统一决定。
- 现有配置服务负责本地模板及排序。界面不另建配置源，不改变会话、远控协议或用户项目网络权限。

```mermaid
flowchart LR
  P[内置插件和个人来源] --> S[Host 本地目录] --> I[商店与会话]
  A[打包资源] --> I
  A --> R[代码和文档渲染]
  C[本地默认配置] --> D[桌面命令与 Web 平台] --> H[按语言显示帮助]
```

## 验收

1. Chromium 桌面、窄屏加载真实组件，拒绝并记录所有跨源请求。两种模式可选择本地推荐，代码有语法颜色，Mermaid 输出 SVG，模型供应商图标从本地加载，旧目录的远端图片不请求。内置插件和同名个人插件可见，排除的官方项在旧数据中不可见。
2. 在隔离桌面副本、Web 测试中提供不同的本地和远端配置，确认中英文社区、反馈、空配置与刷新行为均取自本地，远端请求数为零。
3. 用现有 Office 测试核对本地 PDF 资源。运行目标包类型检查、格式与 lint 和变更架构检查。无需网络回退，无用户数据迁移。

## 复测入口

在仓库根目录执行以下命令。若没有默认 Chrome，可通过 `CHROME_EXECUTABLE_PATH` 指定 Chromium。

```sh
node --test packages/ui/test/browser/manual-review/pending/intranet-resources.test.mjs
node --import tsx --test packages/web/test/anonymous-requests.test.mjs
pnpm --dir apps/aibuddy-cli/packages/office-runtime exec vitest run src/adapters/assets.test.ts ui/cjkFonts.test.ts ui/viewers/align.test.ts
```

桌面隔离回归位于 `packages/desktop/test/e2e/feedback/help` 和 `packages/desktop/test/e2e/settings/general/settings-client-language-header.test.ts`。HC 检查菜单、反馈配置及 Web 重载，VR 检查没有远程漏洞地址时的通用反馈入口，CLH 检查多语言切换和旧配置迁移。
