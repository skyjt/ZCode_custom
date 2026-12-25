#!/usr/bin/env bash
set -euo pipefail

version=$(node -p 'require("./package.json").version')
tag="v$version"
cd release
# 仅接受本次 Linux 双架构构建生成的精确文件名和摘要，避免混入旧制品。
files=("AIbuddy-$version-linux-x64.deb" "AIbuddy-$version-linux-arm64.deb" SHA256SUMS)
sha256sum "${files[0]}" "${files[1]}" > SHA256SUMS
cat checksums-linux-x64.txt checksums-linux-arm64.txt | cmp - SHA256SUMS
for file in "${files[@]}"; do test -s "$file"; done

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
if git rev-parse --verify "refs/tags/$tag" >/dev/null 2>&1; then
  test "$(git rev-parse "$tag^{commit}")" = "$GITHUB_SHA"
else
  git tag -a "$tag" "$GITHUB_SHA" -m "AIbuddy $tag"
  git push origin "refs/tags/$tag"
fi

if ! api=$(gh release view "$tag" --json apiUrl --jq .apiUrl); then
  gh release create "$tag" --verify-tag --target "$GITHUB_SHA" --draft --title "AIbuddy $tag" --notes-file ../scripts/release/release-notes.md
  api=$(gh release view "$tag" --json apiUrl --jq .apiUrl)
fi
check_draft() {
  gh api "$api" > release-state.json
  jq -e --arg tag "$tag" --arg sha "$GITHUB_SHA" \
    '.draft and .tag_name == $tag and .target_commitish == $sha' release-state.json >/dev/null
}
check_draft
gh release upload "$tag" "${files[@]}" --clobber
check_draft
jq -e '.assets | length == 3' release-state.json >/dev/null
for file in "${files[@]}"; do
  digest="sha256:$(sha256sum "$file" | cut -d' ' -f1)"
  jq -e --arg name "$file" --arg digest "$digest" \
    'any(.assets[]; .name == $name and .state == "uploaded" and .digest == $digest)' release-state.json >/dev/null
done
test "$(gh api "repos/$GITHUB_REPOSITORY/commits/$tag" --jq .sha)" = "$GITHUB_SHA"
gh release edit "$tag" --draft=false --prerelease=false --latest
