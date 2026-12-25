# AIbuddy 桌面发布

## 规则

- 桌面版升级到 `4.2.0`，保留界面性能优化、六项内网技能和按平台内置的 OfficeCLI。macOS 最低版本为 13。应用版本唯一来源是根 `package.json`；CLI 独立版本不随桌面版本修改。
- 本地直接运行 Electron 时必须提供有效的 SemVer 壳版本，避免 Linux 上的 `0.0` 令更新器在首窗前抛错。打包时由 electron-builder 的 `extraMetadata.version` 注入根版本。
- UI 只在构建时导入 shadcn 的 Tailwind CSS。脚手架不进入桌面运行依赖，避免与 Computer Use 共享的 MCP SDK 依赖被 pnpm 去重后，打包器漏收完整子树。保持 `allowMissingDependencies: false`。
- 打包时排除 TypeScript 的增量缓存。ASAR 重打包后必须能读出根清单，且版本和主进程入口与本次构建一致，校验失败不得生成安装包。
- GitHub Actions 手动触发五个原生 runner：Linux x64/arm64、Windows x64、macOS x64/arm64。产物分别为两份 `.deb`、一份 NSIS `.exe`、两份 `.dmg`。
- 复用现有 runtime 准备、生产构建及 electron-builder 配置。每个阶段只运行一次；本地 runtime 准备只处理本机资源，远端资源由 `pnpm prepare:remote-assets` 单独生成，桌面内置 Agent、插件与搜索工具完整打包。
- 先准备本地 runtime、生成 CLI workspace 包的 dist，再执行品牌及 API 回归检查；全新 checkout 不得依赖开发机已有构建缓存。
- 安装依赖时禁用自动生命周期脚本；显式安装 Electron，使用仓库已提供的 N-API prebuild。Linux node-pty 仍由既有 beforePack 恢复。这避免宿主 Ubuntu 的临时原生编译物进入 Debian 10 包；所需原生绑定必须通过成包测试。
- Linux arm64 安装锁定依赖时限制为一个 pnpm 导入线程，避免同时移动父包和嵌套依赖的暂存目录。各平台重命名暂存目录时若遇到 ENOENT，以一个线程沿用同一锁文件重试一次。其他错误或再次失败直接停止。随包 npm 在摘要校验后由桌面构建依赖 tar 解包，支持归档与临时目录位于不同 Windows 盘符。Apple Silicon 使用 macOS 26 原生构建机，客户端最低版本不变。
- afterPack 完成 ASAR 重打包后负责恢复 macOS node-pty `spawn-helper` 的执行权限；ASAR 解包不保留 unpacked 文件的可执行位，必须在最终产物上修复。成包终端测试必须执行真实 shell 并收到输出。
- Debian 包声明 glibc 2.28 及桌面运行依赖。检查最终 deb（包括 app.asar 解包内容）内每个 ELF 的架构和所需 GLIBC、GLIBCXX、CXXABI 版本；不能仅检查 deb 的 Depends。
- 两种 deb 均放入对应架构的 Debian 10 Buster 容器安装，在 Xvfb 下启动真实成包应用，并验证首页、node:sqlite 及 node-pty。macOS/Windows 也启动各自成包应用验证相同基础能力。
- Windows 正式包保持禁用 Node Inspector 参数。成品验证复用桌面测试的独立进程管理器启动应用，在临时用户目录的本机随机端口验证首页和图标，再以同一安装目录的 Electron 可执行文件在 Node 模式加载成品 ASAR，验证产品标识、版本、SQLite、终端和办公读写。两段均须通过，退出时释放测试进程。Linux 与 macOS 继续在应用主进程执行运行时检查。
- Windows 的一次性 Node 验证进程在每个步骤写入进度，全部检查完成并落盘结果后显式退出。父进程要求正常退出并读取完整结果逐项核对，超时、异常、缺失结果均失败。不得通过修改安装包的调试开关来配合测试。
- 成包检查从实际 resources 目录调用 OfficeCLI 启动脚本，核对固定版本，并在临时目录完成 DOCX/XLSX/PPTX 中文内容的创建、写入、读取和校验；沿用启动脚本的离线开关，任一失败阻止发布。Linux 在上述 Debian 10 容器中执行同一检查。
- Buster 容器同时使用 Debian 主归档和 security 的 `buster/updates` 归档，保留基础镜像中安全更新库的配套依赖，避免仅配置主归档时 GTK 依赖无法解析。
- 所有测试使用临时用户数据目录，不读取开发者现有 AIbuddy/ZCode 配置。CI 不需要真实 API Key，不验证真实模型服务。
- 每个平台上传安装包、SHA-256 清单与测试证据。只有五个平台全部成功，且手动输入 `publish=true`，才允许创建同一 commit 的注释标签及普通 Latest Release。
- Debian 打包器的 x64 文件名使用 `amd64`；收集阶段将其统一为发布文件名中的 `x64`，不修改包内的 Debian `Architecture: amd64`。
- Linux x64 正式版沿用 Buddy 的离线运行环境。桌面基础包 → 桌面 ABI 校验 → 加入已单独校验的 Hindsight → 重建 deb 并生成正式版校验清单 → Debian 10 安装及非 root 记忆测试。只收集一次最终产物，任一步失败均不发布。应用版本和标签仍取自根清单，Debian 包版本使用 `<根版本>+uos1`，保证可以从同根版本的 `+buddyN` 直接升级。其他架构不混入 x86_64 资源，不变更用户数据或记忆格式。
- 先创建草稿 Release、上传并核对完整的五份安装包与校验清单，再公开；失败保留日志和草稿。重试可复用同一 commit 的标签，不得移动已存在且指向不同 commit 的标签。
- 当前无发布签名证书；Windows/macOS 产物不声明已获得开发者签名或 Apple 公证。Release 说明公开这一状态。

## Buddy 试用版

- UOS 20 amd64 日常交付使用独立的 `buddy-release.yml`。维护者将已验证的源码提交和新标签推到 GitHub。标签为 `v<根版本>-buddy.<正整数>`，序号不得带前导零。分支推送、删除标签或普通稳定版标签不发起 Buddy 发布。
- 标签决定试用序号，Debian 包版本为 `<根版本>+buddy<序号>`，Electron 版本沿用根清单。验收示例为 `v4.2.0-buddy.4`、`4.2.0+buddy4` 和 `AIbuddy-4.2.0-buddy4-UOS20-amd64.deb`。拒绝与根版本不一致的标签。
- 在 Ubuntu 24.04 从标签源码安装锁定依赖，构建 Agent 和 Electron。原生 deb 先通过现有 Debian ABI 和 Cua 资源检查。内置记忆运行环境由 `prepare-hindsight.sh` 安装并单独校验。组装时更新软件包大小、文件摘要和版本。最终包在 Debian 10 容器中安装，除原有桌面检查外，还要以非 root 身份运行内置记忆服务冒烟检查。
- 只有发布任务具有写入权限。它核验标签仍指向本次构建提交、清单与安装包相符，使用同一提交的预发布草稿。重复执行只允许补齐同名同内容的草稿，不覆盖已公开版本或冲突附件。确认 GitHub 上的安装包及校验文件摘要后才公开预发布。保留原稳定版 Latest，输出安装包直链。

```mermaid
flowchart LR
  T[新 Buddy 标签] --> B[Actions 源码构建]
  B --> V[桌面 ABI 校验与内置记忆资源准备]
  V --> P[重封 deb 并生成 SHA256SUMS]
  P --> S[Debian 10 桌面和记忆冒烟检查]
  S --> A[传递通过检查的产物]
  A --> D[核对标签和草稿内容]
  D --> R[GitHub 预发布与下载链接]
```

## 五平台正式版所有者与顺序

版本由根 package.json 所有；平台资产由既有 desktop 打包脚本所有；工作流只组织构建、成包验证和发布，不保存业务状态。

```mermaid
flowchart LR
  C[固定 Git commit / 版本] --> P[准备本地 runtime / CLI 产物]
  P --> Q[类型 / lint / 架构 / 回归检查]
  Q --> B[五个平台原生构建]
  B --> V[成包启动与终端检查]
  V --> L[Linux 额外 Debian 10 / ELF 检查]
  L --> A[安装包 / SHA-256 / 验证证据]
  A --> G[全部通过 + publish=true]
  G --> T[同 commit 注释标签]
  T --> D[草稿上传 / 校验]
  D --> R[普通 Latest Release]
```

## 验收边界

CI 成包启动、终端、SQLite 和 OfficeCLI 文档读写成功代表这些基础能力兼容；真实 API、GPU、音视频、系统权限、Office/WPS 排版效果及 UOS 20 实机性能仍需目标环境验证。

## Linux 成包终端尺寸

Linux x64 和 arm64 桌面包使用现有 `@lydell/node-pty-linux-*` 预编译绑定。其 `resize` 需要宽高像素参数，原 `node-pty` 的三参数调用会在每次打开或调整终端时失败。打包器是平台资产的唯一所有者，终端业务接口继续只传行列数。

```text
Linux 目标平台 → 已锁定的平台包 → beforePack 提供 pty.node
                            → afterPack 解出的临时 ASAR 目录使用同包 unixTerminal.js
                            → 原 sourcemap 清理及重打包 → Debian 10 真机进程验证尺寸
```

仅覆盖成包暂存目录内的 Unix 适配文件。不得改写工作区已安装的 JS、共享分发包或其他平台产物。平台文件缺失则阻止出包。验收覆盖两个 Linux 架构资产来源、非 Linux 跳过、打包后无 sourceMappingURL，以及 Linux 真实 shell 的 `stty size` 回显与 resize 目标一致。保持原 macOS 和 Windows 测试。
