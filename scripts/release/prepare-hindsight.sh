#!/bin/bash
# Build only. The deployed client uses no package manager or system PostgreSQL.
set -euo pipefail
umask 022
here=$(cd "$(dirname "$0")" && pwd)
source_dir="$here/buddy-memory"
dest=$(realpath -m "${1:?provide the target buddy-memory directory}")
test ! -e "$dest/python"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$dest"
cd "$work"
get() {
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 4 "$2" -o "$1"
  echo "$3  $1" | sha256sum -c -
}
get python.tar.gz https://github.com/astral-sh/python-build-standalone/releases/download/20261110/cpython-3.12.16%2B20261110-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz 6a9e62dad033790aef722dbd370e0ce76ce17b73627ba3ae679f537049350b39
get pg0 https://github.com/hindsightai/pg0/releases/download/v0.18.1/pg0-linux-x86_64-musl c9179176bdb2c976f3a35b7142abbff987efb6c88de7ab107af812f4ee54393a
get musl.deb https://deb.debian.org/debian/pool/main/m/musl/musl_1.2.5-3.1~deb13u1_amd64.deb fd4231e1c189c0ebe01182747f83817593fefa7f6b690c484410646288b60058
dpkg-deb -x musl.deb musl
install -m755 musl/usr/lib/x86_64-linux-musl/libc.so musl.so
chmod 755 pg0
# Unpack pg0's bundled PostgreSQL and pgvector in isolation. Never ship its data dir.
docker run --rm --network none --user 65534:65534 -e HOME=/tmp/buddy \
  -v "$PWD/pg0:/pg0:ro" -v "$PWD/musl.so:/lib/ld-musl-x86_64.so.1:ro" \
  -v "$PWD/musl.so:/lib/libc.musl-x86_64.so.1:ro" debian:buster bash -ec '
    mkdir -m 700 "$HOME"
    export PG0_PASSWORD="$(cat /proc/sys/kernel/random/uuid)"
    /pg0 start --port 5555 -c fsync=on -c max_connections=32 >/dev/null
    "$HOME/.pg0/installation/18.7.0/bin/pg_ctl" -D "$HOME/.pg0/instances/default/data" -m fast -w stop >&2
    tar -C "$HOME/.pg0/installation" -cf - 18.7.0
  ' | tar -xf -
mv 18.7.0 "$dest/pg0"
install -m644 musl/usr/share/doc/musl/copyright "$dest/pg0/musl-copyright"
install -m755 musl.so "$dest/pg0/lib/libc.musl-x86_64.so.1"
test -s "$dest/pg0/lib/vector.so"
for file in "$dest"/pg0/bin/*; do
  if [[ $(patchelf --print-interpreter "$file" 2>/dev/null || true) = /lib/ld-musl-x86_64.so.1 ]]; then
    patchelf --set-interpreter /opt/AIbuddy/resources/buddy-memory/pg0/lib/libc.musl-x86_64.so.1 "$file"
  fi
done
tar -xzf python.tar.gz -C "$dest"
python="$dest/python/bin/python3"
platforms=()
for version in {28..17}; do platforms+=(--platform "manylinux_2_${version}_x86_64"); done
"$python" -I -m pip install --disable-pip-version-check --index-url https://pypi.org/simple --no-compile \
  --no-deps --only-binary=:all: --require-hashes --target site "${platforms[@]}" --platform manylinux2014_x86_64 \
  --platform manylinux2010_x86_64 --platform manylinux1_x86_64 -r "$source_dir/requirements.txt"
# Console launchers are builder-specific. Preserve wheel license files and package data.
mv site/bin tools
cp -a site/. "$dest/python/lib/python3.12/site-packages/"
install -m644 "$source_dir"/*.py "$source_dir/requirements.txt" "$dest/"
install -m755 "$source_dir/smoke.sh" "$dest/"
chmod -R a+rX,go-w "$dest"
node "$here/verify-memory-abi.mjs" "$dest"
