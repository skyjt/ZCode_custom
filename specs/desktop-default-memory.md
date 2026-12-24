# 桌面默认堆增长参数

桌面主进程在 Electron ready 前为 Chromium 的 js-flags 设置默认值 `--heap-growing-percent=25`，正常入口、开发入口及已有低内存入口共用同一个策略。保持 Windows、macOS、Linux 一致，不修改用户配置、快捷方式、CLI、浏览器 Web 或 GPU 策略。该参数控制 V8 堆增长幅度，不是内存上限。

```text
调用方启动参数 → Electron 主进程早期初始化 → Chromium 命令行 → 首个及后续渲染进程
```

主进程只补齐缺失项。若有效的 js-flags 已指定该项，包括 0、下划线拼写和独立值，原样保留。其余 V8 参数和普通命令行参数不变。重复初始化不再写入。若用户提供无效的显式值，交由 V8 原有逻辑处理。切换参数需完整退出单实例应用后生效。

## 验收

- DM01 默认启动写入一次，旧快捷方式再次指定 25 时无重复。
- DM02 合并其他 js-flags 仍只有一个有效开关，普通参数保持原样。明确指定其他比例或 0 时不覆盖。
- DM03 用真实 Electron 创建隐藏窗口，核对默认、带其他参数和显式覆盖三种启动下的渲染进程命令行。

## 验证记录

在仓库根目录执行 `pnpm exec tsx --test packages/desktop/test/desktopDefaultMemory.test.ts`，覆盖 8 个用例。Linux 上用 Electron 44.7.0 加载相同的早期初始化模块，创建隐藏 BrowserWindow，读取渲染进程命令行。默认启动、附带其他参数、显式 40、旧入口显式 25 和下划线显式 0 五组各只有一个 js-flags。带 `--expose-gc` 的两组窗口内均可调用 gc。该设置作用于初始化后创建的 Chromium 渲染进程，不尝试在运行中重设已初始化的主进程 V8。
