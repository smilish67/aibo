#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -f ../dist/index.html
test -x node_modules/electron/dist/electron
suite=test/desktop.mjs
if [[ ${1:-} == --packaged ]]; then
  test -f out/unpacked/resources/app/core.cjs
  suite=test/packaged.mjs
fi
home=$(mktemp -d /tmp/aibo-native.XXXXXXXX)
trap 'rm -rf -- "$home"' EXIT

# Never use a host display, service on port 4310, account or configured adapter. Only the browser of
# the server lies outside of the disposable home.
env -i HOME="$home" PATH="$PATH" LANG=C.UTF-8 TMPDIR="$home" \
  PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" \
  unshare --map-current-user --net --keep-caps bash -ec '
    ip link set lo up
    exec xvfb-run -a -s "-screen 0 1680x1050x24 -nolisten tcp" node --test "$1"
  ' bash "$suite"
