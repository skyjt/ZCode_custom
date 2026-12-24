# 内网版插件与搜索

## 适用范围

使用现有内网版构建。官方目录只列随包提供的插件，离线首次运行、升级、打开商店、
搜索插件和恢复内置插件都不访问公网市场、图标 CDN 或 Sites 服务。桌面包、开发暂存、
远端 Agent 和 SEA 不分发官方 `zcode-site`、`image-search`，不创建 Sites 命令代理。
官方身份继续使用 `zcode-plugins-official`，不更改已保留插件的启停、卸载抑制和版本规则。

保留内网技能、OfficeCLI、documents、pdf、presentations、spreadsheets、browser-use、
node-repl-host、computer-use、android-emulator、ios-simulator、visualize、design、
skill-creator、plugin-creator、zcode-guide 及 restore-legacy-sessions。隐藏宿主和旧会话恢复入口
仍按现有规则处理。保留本地及自定义插件、用户显式配置的内网市场与 MCP。按完整插件 ID
匹配，不按裸名称拦截同名的自建插件。

内置 WebSearch 会调用模型提供方的公网搜索，故不注册该工具。继续支持用户主动提供 URL 的
WebFetch、内置浏览器及自定义 MCP。此处只限制内置功能及其自动请求，不提供系统级网络隔离。

## 状态与迁移

```text
Bootstrap 内置定义 → 本地 seed → bundled-marketplace.json → 官方离线目录
旧官方 CDN/Claude 登记与缓存 → 不作自动更新或目录来源
共享层完整 ID 规则 → CLI 首次发现、实时重读、设置、命令、技能、子代理和商店过滤
用户指定目录或私有市场 → 沿用原信任和启停规则 → 现有插件运行时
```

旧版写入的安装记录、显式启用项和遗留缓存不能恢复已移除的官方插件。仅在读取时排除；
不删除用户文件，不清空第三方安装记录。即使内置目录暂不可用，也不回退到旧公网源。
内置缺件沿用原诊断，用户指定的自建源失败保持原有错误语义。无新开关、协议或数据库迁移。

## 验收

- 插件定义、桌面、远端和 SEA 清单统一。默认启用集合与 Bootstrap 一致，保留六项内网技能与 Office。
- 旧的安装清单、内置目录、CDN 清单及启用记录共存时，首读和实时重读都不注入已移除插件，
  同名个人插件继续可用，官方目录刷新不发网络请求。
- 已保留内置插件仍可停用、卸载和离线恢复。内网模式即使模型支持原生搜索也不公开 WebSearch；
  WebFetch 仍在原先可用的工具集合中。
