# UOS x64 离线运行时

这些归档仅在 Linux x64 打包阶段展开。校验规则在 `packages/desktop/scripts/stage-uos-runtime.mjs`，发布门禁在 `scripts/release/verify-linux.mjs`。无需在终端用户电脑上执行这些构建步骤。

## Cua Driver

[上游 0.85.0](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.85.0) 的 Linux x64 CLI 预编译包引用 GLIBC_2.29 和 GLIBC_2.30。此处由对应的[源码标签](https://github.com/trycua/cua/tree/cua-driver-rs-v0.85.0)在 Debian 10.13 x64、glibc 2.28、Rust 和 Cargo 1.97.1 下重新编译，使用原始锁文件，无代码改动。GitHub 源码标签 tar.gz 的 SHA-256 为 `8ca26e5074928130fb6f26eceabd69f6170999ed500e7166953fef72dce2a70c`。驱动及上游根目录 LICENSE.md 和 Rust 驱动 THIRD_PARTY_NOTICES.md 一并归档。

预备 build-essential、pkg-config、libx11-dev、libxi-dev、libxtst-dev、libxext-dev、libwayland-dev、libxkbcommon-dev 和与锁文件一致的 Cargo vendor 依赖。断网构建时从仓库根目录调用已有脚本。以下命令用独立工作目录，路径变量由构建机提供。

```bash
set -euo pipefail
umask 022
bash scripts/release/build-cua-debian10.sh "$SOURCE" "$VENDOR" "$OUTPUT"
mkdir -p "$OUTPUT/cua"
install -m755 "$OUTPUT/release/cua-driver" "$OUTPUT/cua/"
install -m644 "$SOURCE/LICENSE.md" "$SOURCE/libs/cua-driver/rust/THIRD_PARTY_NOTICES.md" "$OUTPUT/cua/"
tar --format=gnu --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$OUTPUT" -cf - cua | gzip -n -6 > "$OUTPUT/cua-driver-0.85.0-linux-x64.tar.gz"
```

## GTK 3 备用绑定

由 Debian buster 已验签的归档软件包生成。包名和版本、来源散列见 `scripts/release/stage-uos-gtk.py`。压缩包中同时附带上游版权和许可证。仅供缺少系统绑定的 CPython 3.7 x64 装载。

```bash
python3 scripts/release/stage-uos-gtk.py "$DEB_CACHE"
tar --format=gnu --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C packages/desktop/bundled-tools/linux-x64 --transform='s/^uos-gtk/gtk37/' -cf - uos-gtk | gzip -n -6 > "$OUTPUT/gtk37-linux-x64.tar.gz"
```

更新时先校验来源、解压后内容、权限和 ABI，再更新归档及散列。脚本中的构建选项、构建路径或工具链变化可能改变文件摘要。执行 `node --test scripts/release/release.test.mjs`、视觉输入测试和断网 Debian 10 安装验证。
