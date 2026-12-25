#!/usr/bin/env bash
set -euo pipefail

version=$(node -p 'require("./package.json").version')
if [[ ${1:-} == package-stable ]]; then
  # 原始版本号低于已安装的 +buddyN，正式版需保证 dpkg 可直接升级。
  deb_version="$version+uos1"
  installer="AIbuddy-$version-linux-x64.deb"
  checksum=checksums-linux-x64.txt
else
  tag=${GITHUB_REF_NAME:?Missing Buddy release tag}
  if [[ ! $tag =~ ^v([0-9]+\.[0-9]+\.[0-9]+)-buddy\.([1-9][0-9]*)$ || ${BASH_REMATCH[1]} != "$version" ]]; then
    echo "Expected v$version-buddy.<positive number>, got $tag" >&2
    exit 1
  fi
  number=${BASH_REMATCH[2]}
  deb_version="$version+buddy$number"
  installer="AIbuddy-$version-buddy$number-UOS20-amd64.deb"
  checksum=SHA256SUMS
fi

package_buddy() {
  umask 022
  local base="packages/desktop/dist/AIbuddy-$version-linux-amd64.deb"
  local stage
  test "$(dpkg-deb -f "$base" Package)" = aibuddy
  test "$(dpkg-deb -f "$base" Architecture)" = amd64
  test "$(dpkg-deb -f "$base" Version)" = "$version"
  mkdir -p release
  stage=$(mktemp -d "${RUNNER_TEMP:?}/buddy-deb.XXXXXXXX")
  # 桌面及 ASAR 先按桌面 ABI 扫描。内置记忆资源由准备脚本单独校验。
  node scripts/release/verify-linux.mjs "$base" x64 "$stage"
  # verify-linux 解出的 asar 副本仅供 ELF 检查，不随 deb 再打包。
  rm -rf -- "$stage/asar"
  dpkg-deb --control "$base" "$stage/DEBIAN"
  chmod 755 "$stage" "$stage/DEBIAN"
  bash scripts/release/prepare-hindsight.sh "$stage/opt/AIbuddy/resources/buddy-memory"
  test -s "$stage/opt/AIbuddy/resources/buddy-memory/smoke.sh"
  (
    cd "$stage"
    find . -path ./DEBIAN -prune -o -type f -printf '%P\0' | LC_ALL=C sort -z | xargs -0 md5sum > DEBIAN/md5sums
    size=$(du --apparent-size --exclude=DEBIAN -sk . | cut -f1)
    sed -i "s/^Version:.*/Version: $deb_version/;s/^Installed-Size:.*/Installed-Size: $size/" DEBIAN/control
  )
  dpkg-deb --root-owner-group -Zxz -z1 --threads-max=3 --build "$stage" "release/$installer"
  test "$(dpkg-deb -f "release/$installer" Version)" = "$deb_version"
  (cd release && sha256sum "$installer" > "$checksum")
}

publish_buddy() {
  local repo=${GITHUB_REPOSITORY:?} sha=${GITHUB_SHA:?}
  local api asset digest info url
  cd release
  sha256sum "$installer" | cmp - SHA256SUMS
  test "$(gh api "repos/$repo/commits/$tag" --jq .sha)" = "$sha"
  if ! api=$(gh release view "$tag" --json apiUrl --jq .apiUrl); then
    gh release create "$tag" --verify-tag --target "$sha" --draft --prerelease --latest=false \
      --title "AIbuddy $version Buddy 试用版 $number · UOS 20 x64" \
      --notes-file ../scripts/release/buddy-notes.md
    api=$(gh release view "$tag" --json apiUrl --jq .apiUrl)
  fi
  # 已发布的附件不可替换。中断后只补传当前提交的预发布草稿中缺失的文件。
  for asset in "$installer" SHA256SUMS; do
    info=$(gh api "$api")
    jq -e --arg tag "$tag" --arg sha "$sha" \
      '.draft and .prerelease and .tag_name == $tag and .target_commitish == $sha' <<<"$info" >/dev/null
    digest="sha256:$(sha256sum "$asset" | cut -d' ' -f1)"
    if ! jq -e --arg file "$asset" 'any(.assets[]; .name == $file)' <<<"$info" >/dev/null; then
      gh release upload "$tag" "$asset"
    fi
    gh api "$api" | jq -e --arg file "$asset" --arg digest "$digest" \
      'any(.assets[]; .name == $file and .state == "uploaded" and .digest == $digest)' >/dev/null
  done
  gh api "$api" | jq -e '.draft and .prerelease and (.assets | length == 2)' >/dev/null
  test "$(gh api "repos/$repo/commits/$tag" --jq .sha)" = "$sha"
  gh release edit "$tag" --draft=false --prerelease --latest=false
  url=$(gh api "$api" | jq -er --arg file "$installer" \
    'select(.prerelease and (.draft | not)) | .assets[] | select(.name == $file) | .browser_download_url')
  printf '[下载 %s](%s)\n' "$installer" "$url" | tee -a "$GITHUB_STEP_SUMMARY"
}

case ${1:-} in
  check) echo "$tag → $deb_version → $installer" ;;
  package|package-stable) package_buddy ;;
  publish) publish_buddy ;;
  *) echo 'Usage: buddy.sh check|package|package-stable|publish' >&2; exit 2 ;;
esac
