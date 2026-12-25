# 内网版界面语言

设置、侧栏菜单和独立窗口统一使用 `packages/shared/src/protocol.ts` 中的 `SUPPORTED_LOCALES`。语言名称和系统语言解析位于 `packages/shared/src/locale.ts`。桌面和 Web 均使用本地字典。

| 语言 | 界面代码 | 文案表 |
| --- | --- | --- |
| 简体中文 | `zh-CN` | `packages/ui/src/i18n/locales/zh-CN.ts` |
| English | `en-US` | `packages/ui/src/i18n/locales/en-US.ts` |

跟随系统时，中文标签（含繁体）显示简体中文，其他系统语言显示英语。用户选择具体语言后由 IntlProvider 串行写入偏好并通知其他窗口。请求头采用已解析的界面语言。中文文案缺少某个键时回退到对应的英文文案。聊天内容、文档与模型回复语言独立于该设置。

## setting.json 存储格式与降级兼容

`locale` 与 `uiLocale` 保存界面语言，`localePreference` 与 `uiLocalePreference` 保存偏好。偏好还允许 `system`。两组字段同时存在且冲突时，沿用旧字段以兼容旧客户端的修改。读取历史版本选择过的其他八种语言时，在校验整份设置前将其迁移成英语，保留项目、供应商与其他偏好。迁移使用原有写锁。

原生菜单冷启动、设置服务和渲染进程共享同一解析规则。交互验证覆盖重启、切换语言、恢复旧设置和本地帮助。详见 [内网界面规范](../../specs/intranet-presentation.md)。
