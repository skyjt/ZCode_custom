# 本机项目固定要求

本模块独占读写用户主目录下 .aibuddy/project-instructions 中按本机项目绝对路径散列的 Markdown。只有本机 Host 通过 IMemoryService 保存。Node ContextSource 按同一键只读。空值删除，新增、更新、删除均在单项目文件锁内比较版本，用原子写入避免半份文件。调用方不提供文件名或保存目录。拒绝超限、疑似敏感字段和链接。返回 stale 或 invalid 供设置页区分并发修改与输入错误，其余 I/O 错误抛出，不将正文写入错误信息。
