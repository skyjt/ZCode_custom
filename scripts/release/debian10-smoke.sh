#!/usr/bin/env bash
set -euo pipefail

# Buster 已归档；从 Debian 官方归档安装真实系统依赖，在容器内验证成包。
# 基础镜像已含安全更新；只配置主归档会让 amd64 的 GTK 依赖版本无法配套安装。
printf '%s\n' \
  'deb http://archive.debian.org/debian buster main' \
  'deb http://archive.debian.org/debian-security buster/updates main' > /etc/apt/sources.list
apt-get -o Acquire::Retries=3 -o Acquire::Check-Valid-Until=false update
DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
  /artifacts/*.deb xvfb xauth fonts-noto-cjk ca-certificates
if [[ ${AIBUDDY_BUDDY_SMOKE:-0} == 1 ]]; then
  # PostgreSQL 禁止以 root 初始化。把库和缓存放在独立的普通用户目录。
  memory_home=$(mktemp -d)
  chown nobody "$memory_home"
  (
    cd "$memory_home"
    runuser -u nobody -- env HOME="$memory_home" \
      bash /opt/AIbuddy/resources/buddy-memory/smoke.sh
  )
fi
Xvfb :99 -screen 0 1280x900x24 -nolisten tcp > /tmp/xvfb.log 2>&1 &
export DISPLAY=:99
export AIBUDDY_SMOKE_EXECUTABLE=/opt/AIbuddy/aibuddy
export AIBUDDY_SMOKE_OUTPUT=/artifacts
cd /workspace
ELECTRON_RUN_AS_NODE=1 /opt/AIbuddy/aibuddy scripts/release/runtime-smoke.cjs linux
