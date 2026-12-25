# 项目代码检索

`codeMapToolEntry` 是唯一的模型工具入口。输入与输出由 zod 校验。输入为文件或目录路径、模式及可选标识符，输出是本次调用的扫描范围和数量、候选位置、是否截断。以 FileSystemPort 为唯一文件来源，沿用 ToolExecutionContext 的项目根、当前目录、取消和追踪上下文。工作区外或含链接的范围不可扫描。每次查询读取最新文件，无缓存、写入或网络访问，不产生完整文件已读凭据。

```text
registry → executor 校验与授权 → CodeMap → FileSystemPort → 当次候选 → 工具响应
```

详见 docs/design/v2/tool/21-code-map.md。测试位于 tests/code-map.test.ts。
