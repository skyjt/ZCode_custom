AIbuddy v4.2.0 基于 ZCode 4.2.0，保留免登录、第三方和自建模型 API 接入。

升级前请退出 AIbuddy 并备份 `~/.aibuddy` 或自定义数据目录。首次启动会升级数据库。回退旧版时请同时恢复备份。

- 新增 Buddy 对话和自动化。支持提醒、长期记忆与后台子任务。在「设置 → Buddy」选择模型、思考强度和权限。任务分派需要模型支持工具调用。
- UOS 20 / Debian 10 x64 包含按需启动的 Hindsight，配置内网向量模型后即可使用，重排模型可选。arm64 可使用本地文件记忆。电脑控制适用于 UOS 20 x64 本机 X11 桌面。
- 桌面分阶段启动，设置分区、终端和图表按需加载。界面保留简体中文和英语，统一浅色主题。插件设置保留本地管理和离线恢复，移除在线市场。
- 默认内置代码审查、SQL 审查、日志排查、数据检查、技术文档和 UOS/Linux 诊断六项中文技能，可在插件设置中按需关闭。
- 按系统和 CPU 架构内置 OfficeCLI 1.0.152，可在本机创建和编辑 DOCX、XLSX、PPTX。安装后无需联网下载 OfficeCLI，默认关闭其更新检查、自动安装和常驻进程。

技能和 OfficeCLI 运行文件均随安装包提供。AI 对话仍需要配置可访问的模型 API。

| 系统                | 安装包            |
| ------------------- | ----------------- |
| UOS 20 / Debian 10 x64 | `AIbuddy-4.2.0-linux-x64.deb`   |
| Debian 10 arm64     | `AIbuddy-4.2.0-linux-arm64.deb` |

Linux x64 的 Debian 包版本为 `4.2.0+uos1`，可直接从 Buddy 5 试用版升级。应用版本为 `4.2.0`。

发布流程要求 Linux 包通过 glibc 2.28 基线扫描及 Debian 10 容器安装和启动检查。两个架构均需检查首页、SQLite、终端启动，以及 OfficeCLI 的 Word、Excel、PPT 中文内容读写。UOS 20 实机性能、Office/WPS 排版效果、真实 API、硬件加速及系统权限相关功能仍需在目标环境验证。本次未提供龙芯 LoongArch 或 MIPS 安装包。

请从本仓库 Release 下载，并用 `SHA256SUMS` 核对文件。

AIbuddy 使用独立的 `.aibuddy` 数据目录，不自动覆盖或迁移旧 ZCode 数据。此发行版沿用上游开源许可及第三方署名。

**第三方声明核验状态**　安装包附带 [THIRD-PARTY-NOTICES.md](https://github.com/skyjt/ZCode_custom/blob/v4.2.0/THIRD-PARTY-NOTICES.md)。本次发布时，[全仓库清单](https://github.com/skyjt/ZCode_custom/blob/v4.2.0/third-party/inventory.json) 的 `reviewRequired` 仍有 19 项原始声明或来源材料待核验，严格完整性检查尚未通过。该清单覆盖多个平台，不能据此推断单个 Linux 包所含的待核验项数。
