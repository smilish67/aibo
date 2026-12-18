#!/usr/bin/env bash
# Exercise a pinned candidate without changing a tracked file or merging its branch.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
candidate=$(<deploy/mobile-candidate.txt)
[[ $candidate =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid mobile revision.' >&2; exit 1; }
if ! git cat-file -e "$candidate^{commit}" 2>/dev/null; then
  echo 'Fetch the field candidate first with git fetch origin smilish67/aibo-ux-field.' >&2
  exit 1
fi
stage=$(mktemp -d "${TMPDIR:-/tmp}/aibo-mobile.XXXXXXXX")
trap 'node -e "require(\"node:fs\").rmSync(process.argv[1], {recursive:true,force:true})" "$stage"' EXIT
git archive HEAD | tar -xf - -C "$stage"
git archive "$candidate" apps/mobile | tar -xf - -C "$stage"
git ls-tree -r --name-only "$candidate" apps/mobile >> "$stage/deploy/source-files.txt"
(
  cd "$stage"
  npm ci --no-fund --no-audit
  npm run typecheck
  npm run build -w @aibo/desktop -w @aibo/mobile
  node scripts/source-release.mjs --mobile
  npm test -w @aibo/mobile
  npm run test:cross
)
mkdir -p .cache
node -e '
const {cpSync,renameSync,mkdtempSync,existsSync,rmSync,writeFileSync}=require("node:fs")
const next=mkdtempSync(".cache/mobile-new-")
const prev=next+"-old"
const stable=".cache/mobile-preview"
cpSync(process.argv[1],next,{recursive:true})
if (existsSync(stable)) renameSync(stable,prev)
try { renameSync(next,stable) } catch (e) { if(existsSync(prev)) renameSync(prev,stable); throw e }
rmSync(prev,{recursive:true,force:true})
writeFileSync(".cache/mobile-build.txt",process.argv[2]+"\n"+process.argv[3]+"\n")
' "$stage/apps/mobile/dist" "$(git rev-parse HEAD)" "$candidate"
echo 'Candidate validated at .cache/mobile-preview. No Git merge. Enable with deploy/mobile-preview.yml.'
