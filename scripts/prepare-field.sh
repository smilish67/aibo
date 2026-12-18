#!/usr/bin/env bash
# This is an explicit, test-only operation for a downloaded zip or shallow clone.
# A normal full Git checkout can run the UX tests with no extra network access.
set -euo pipefail
cd "$(dirname "$0")/.."
candidate=$(<deploy/mobile-candidate.txt)
[[ $candidate =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid mobile revision.' >&2; exit 1; }
dest=tests/field-candidate
if [[ -f apps/mobile/src/main.tsx ]] || { [[ -e .git ]] && git cat-file -e "$candidate^{commit}" 2>/dev/null; }; then
  echo 'The mobile source for the UX check is already available.'
  exit 0
fi
if [[ -f "$dest/revision.txt" && -f "$dest/apps/mobile/src/main.tsx" ]] &&
   [[ $(<"$dest/revision.txt") == "$candidate" ]]; then
  echo "Mobile test source $candidate already prepared."
  exit 0
fi
if [[ -e "$dest" || -L "$dest" ]]; then
  echo "Refusing to replace existing $dest." >&2
  exit 1
fi
tmp=$(mktemp -d tests/.field.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
git init --quiet --bare "$tmp/repo"
git -C "$tmp/repo" fetch --quiet --no-tags --depth=1 https://github.com/smilish67/aibo.git "$candidate"
test "$(git -C "$tmp/repo" rev-parse FETCH_HEAD)" = "$candidate"
mkdir "$tmp/source"
git -C "$tmp/repo" archive "$candidate" apps/mobile | tar -xf - -C "$tmp/source"
test -f "$tmp/source/apps/mobile/src/main.tsx"
printf '%s\n' "$candidate" > "$tmp/source/revision.txt"
mv "$tmp/source" "$dest"
echo "Mobile test source $candidate ready at $dest. The desktop release is unchanged."
