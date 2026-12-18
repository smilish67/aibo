#!/usr/bin/env bash
# Validate committed sources without using an operator's data, .env or build tree.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
revision=$(git -C "$root" rev-parse HEAD)
sandbox=$(mktemp -d "${TMPDIR:-/tmp}/aibo-release.XXXXXXXX")
trap 'node -e "require(\"node:fs\").rmSync(process.argv[1],{recursive:true,force:true})" "$sandbox"' EXIT
unset TEST_DATABASE_URL WORK_TEST_DATABASE_URL AIBO_TRACK_G_TEST_DB DATABASE_URL DATA_ROOT \
  PGPASSWORD PGPASSWORD_FILE PUBLIC_ORIGIN GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET \
  GOOGLE_TOKEN_KEY GOOGLE_REDIRECT_URI AIBO_BROWSER_ORIGINS AIBO_MODEL_URL AIBO_MODEL \
  AIBO_MODEL_KEY AIBO_MODEL_FILE_CONTEXT AIBO_TIMEZONE VOICE_URL CHARACTER_DIR \
  COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES

git clone --quiet --no-checkout --shared "$root" "$sandbox/repo"
cd "$sandbox/repo"
git checkout --detach --quiet "$revision"
echo "Aibo · $revision"
npm ci --no-audit --no-fund
docker compose config --quiet
AIBO_REAL_TTL=1 npm run verify
npm run build
npm run test:desktop
npm run test:work
npm run test:microphone
npm run test:postgres
npm run test:limits
npm run preview:mobile
# Only the synthetic voice tests run here. The two real overlays are independent.
voice="aibo-voice-test-$(openssl rand -hex 8)"
trap 'docker image rm "$voice" >/dev/null 2>&1 || true; node -e "require(\"node:fs\").rmSync(process.argv[1],{recursive:true,force:true})" "$sandbox"' EXIT
docker build --quiet -t "$voice" apps/voice-worker
docker run --rm --network none --read-only --tmpfs /tmp:mode=1777 \
  --mount "type=bind,source=$PWD/apps/voice-worker/tests,target=/app/tests,readonly" \
  "$voice" python -m unittest discover -s tests -p test_worker.py -v
if [[ "${AIBO_VERIFY_NATIVE:-0}" == 1 ]]; then
  (
    cd apps/desktop/native
    npm ci --no-audit --no-fund
    npm run runtime
    npm test
    npm run test:desktop
  )
else
  echo "Optional native desktop was not selected (AIBO_VERIFY_NATIVE=1)."
fi
test -z "$(git status --porcelain)"
echo "Isolated checks passed for $revision. Google consent, external models, GPU/Tailscale and physical 5G are separate checks."
