#!/usr/bin/env bash
# From WSL on a Windows PC, with the package of make-win.py --local unpacked in out/unpacked. Tries
# Aibo's hands in a program, the hand drawn above it, the window she stands in outside of the app and
# the copies of a project that agents work in.
# All of it on a desktop of its own that nobody sees. It opens nothing of the person's, never touches
# their keyboard or mouse, and leaves nothing behind.
set -euo pipefail
cd "$(dirname "$0")/.."
app=out/unpacked/resources/app
test -f "$app/windows/start.ps1"
temp=$(cd /mnt/c && cmd.exe /d /c 'echo %TEMP%' | tr -d '\r')
home=$(mktemp -d "$(wslpath "$temp")/aibo-windows.XXXXXXXX")
there=$(wslpath -w "$home")
shell() { (cd /mnt/c && powershell.exe -NoProfile -ExecutionPolicy Bypass "$@"); }
clean() {
  # Only what was started from this folder.
  shell -Command "Get-CimInstance Win32_Process | Where-Object { \$_.ProcessId -ne \$PID -and \$_.CommandLine -like '*$(basename "$home")*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }" || true
  sleep 1
  rm -rf -- "$home"
}
trap clean EXIT

rsync -r --exclude resources/app out/unpacked/ "$home/electron/"
mkdir -p "$home/electron/resources/app" "$home/test"
echo '{ "name": "aibo-windows-test", "main": "main.cjs" }' > "$home/electron/resources/app/package.json"
echo "require(require('node:path').join(process.resourcesPath, '../../test/windows', process.env.AIBO_TEST))" \
  > "$home/electron/resources/app/main.cjs"
cp "$app"/*.cjs "$home/"
cp -r "$app/windows" "$home/windows"
cp -r test/windows "$home/test/windows"
shell -File "$there\\test\\windows\\compile.ps1"

failed=0
# hidden <seconds> <what cmd.exe runs>
hidden() {
  shell -File "$there\\test\\windows\\hidden.ps1" "$there\\said.txt" "$2" "$1" | tr -d '\r' > "$home/ended.txt"
  cat "$home/said.txt"
  grep -qx 'exit 0' "$home/ended.txt" || { cat "$home/ended.txt"; failed=1; }
}
hidden 150 "set ELECTRON_RUN_AS_NODE=1&& $there\\electron\\Aibo.exe $there\\test\\windows\\programs-app.cjs"
hidden 90 "set ELECTRON_RUN_AS_NODE=1&& $there\\electron\\Aibo.exe $there\\test\\windows\\web-app.cjs"
hidden 60 "set AIBO_TEST=over-app.cjs&& $there\\electron\\Aibo.exe"
hidden 60 "set AIBO_TEST=outside-app.cjs&& $there\\electron\\Aibo.exe"
# The copies that agents work in, with the Git of Windows and its paths, locks and line ends.
mkdir "$home/temp"
(cd ../../.. && npx esbuild apps/core/test/copies.test.ts --bundle --platform=node --format=cjs \
  --target=node22 --log-level=error --outfile="$home/test/copies.cjs")
hidden 500 "set ELECTRON_RUN_AS_NODE=1&& set TEMP=$there\\temp&& $there\\electron\\Aibo.exe $there\\test\\copies.cjs"
exit $failed
