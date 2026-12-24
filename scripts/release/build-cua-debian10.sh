#!/bin/bash
# 在一台预置好编译依赖的断网 Debian 10 x64 构建机运行。不得在用户桌面安装或注册驱动。
set -euo pipefail
source_root=$(realpath "${1:?Cua 0.85.0 source tree}")
vendor=$(realpath "${2:?Cargo vendor directory}")
mkdir -p "${3:?Output directory}"
export CARGO_TARGET_DIR
CARGO_TARGET_DIR=$(realpath "$3")
test "$(uname -m)" = x86_64
test "$(getconf GNU_LIBC_VERSION)" = 'glibc 2.28'
rustc --version | grep -F 'rustc 1.97.1 '
cd "$source_root/libs/cua-driver/rust"
echo 'c3030e49d902294f7cc85f21392ef0e76d615e8a69db62ed78509bc98edd314c  Cargo.lock' | sha256sum --check
export CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16
export CARGO_PROFILE_RELEASE_OPT_LEVEL=1 CARGO_PROFILE_RELEASE_DEBUG=false CARGO_PROFILE_RELEASE_STRIP=symbols
cargo build --locked --offline --release -j3 -p cua-driver --bin cua-driver \
    --config 'source.crates-io.replace-with="vendor"' --config "source.vendor.directory=\"$vendor\""
binary="$CARGO_TARGET_DIR/release/cua-driver"
required=$(readelf --wide --version-info "$binary" | grep -oE 'GLIBC_[0-9.]+' | sort -Vu | tail -1)
test -n "$required"
test "$(printf '%s\n' "$required" GLIBC_2.28 | sort -V | tail -1)" = GLIBC_2.28
echo "Highest GLIBC symbol $required"
DO_NOT_TRACK=1 CUA_TELEMETRY=0 CUA_DRIVER_RS_UPDATE_CHECK=false "$binary" --version
sha256sum "$binary"
