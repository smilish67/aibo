#!/usr/bin/env bash
# Disposable local Tailscale acceptance, without pairing with a user's network.
set -euo pipefail
cd "$(dirname "$0")/../.."
network="${AIBO_VOICE_NETWORK:-aibo_voice}"
worker="${AIBO_VOICE_HOST:-aibo-voice-worker}"
mount="${TEST_CHARACTER_VOLUME:-aibo_characters}"
test "$(docker network inspect --format '{{.Internal}}' "$network")" = true
docker volume inspect "$mount" >/dev/null
dir=$(mktemp -d)
label="aibo-check-$(openssl rand -hex 5)"
control="$label-control"
server="$label-server"
client="$label-client"
core="$label-core"
headscale=headscale/headscale@sha256:f549a444481d7ab0ad8b506a7ee43cadb00001a20fbaec34b56f8ccb136735e0
tailscale=tailscale/tailscale@sha256:72c1e19e0aedca96b8533bbb0b4368564410ff20b17e53b804eb6c1f04a31be4
cleanup() {
  docker container rm --force "$core" "$client" "$server" "$control" >/dev/null 2>&1 || true
  docker network rm "$label" >/dev/null 2>&1 || true
  for name in private.key ca.crt config.yaml; do
    test ! -f "$dir/$name" || unlink "$dir/$name"
  done
  rmdir "$dir"
}
trap cleanup EXIT
cp tests/stage/headscale.yaml "$dir/config.yaml"
openssl req -x509 -nodes -newkey rsa:2048 -subj '/CN=control.aibo.test' \
  -addext 'subjectAltName=DNS:control.aibo.test' -keyout "$dir/private.key" \
  -out "$dir/ca.crt" -days 1 >/dev/null 2>&1
docker network create --internal "$label" >/dev/null
docker run --name "$control" -d --network "$label" --network-alias control.aibo.test \
  --mount type=bind,source="$dir",target=/etc/headscale,readonly \
  --tmpfs /var/lib/headscale --tmpfs /var/run/headscale "$headscale" serve >/dev/null
for node in "$server" "$client"; do
  docker run -d --name "$node" --network "$label" --cap-add=NET_ADMIN \
    --device /dev/net/tun --hostname="$node" -v "$dir/ca.crt:/etc/lab-ca.pem:ro" \
    -e SSL_CERT_FILE=/etc/lab-ca.pem -e TS_NO_LOGS_NO_SUPPORT=true \
    --entrypoint tailscaled "$tailscale" --state=mem: --no-logs-no-support \
    --socket=/var/run/tailscale/tailscaled.sock >/dev/null
done
testuser=$(docker exec "$control" headscale users create testuser -o json |
  node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).id)')
for node in "$server" "$client"; do
  docker exec "$control" headscale preauthkeys create --user "$testuser" --expiration 3m -o json |
    node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).key)' |
    docker exec -i "$node" sh -ec 'umask 077; cat >/tmp/join; tailscale up --accept-dns=false --login-server=https://control.aibo.test --auth-key=file:/tmp/join --timeout=20s; unlink /tmp/join'
done
ip=$(docker exec "$server" tailscale ip -4)
docker exec "$client" tailscale ping --timeout=6s --c 3 "$ip"
docker network connect "$network" "$server"
common=(--read-only --cap-drop ALL --security-opt no-new-privileges=true --tmpfs /tmp:mode=1777
  -w /aibo -u 1000:1000 --mount "type=bind,source=$PWD,target=/aibo,readonly")
docker run -d --name "$core" --network "container:$server" "${common[@]}" \
  --tmpfs /data:uid=1000,gid=1000,mode=0700 -e DATA_ROOT=/data -e DATABASE_URL=sqlite::memory: \
  -e HOST="$ip" -e PUBLIC_ORIGIN="http://$ip:4310" -e VOICE_URL="http://$worker:8000" \
  --mount "type=volume,source=$mount,target=/data/characters,readonly" \
  -e AIBO_ISOLATED_LAB=1 \
  node:24-bookworm-slim node --import tsx tests/stage/planner-fixture.ts selection >/dev/null
for i in {1..40}; do
  if docker exec "$client" wget -q -O /dev/null "http://$ip:4310/health" 2>/dev/null; then break; fi
  if test "$i" = 40; then echo 'Test Core did not start' >&2; exit 1; fi
  sleep .25
done
docker run --rm --network "container:$client" "${common[@]}" -e AIBO_ISOLATED_LAB=1 \
  -e AIBO_TEST_ORIGIN="http://$ip:4310" -e TEST_CHARACTER="${TEST_CHARACTER:-amadeus}" \
  node:24-bookworm-slim node --import tsx tests/stage/tailnet.ts
docker exec "$client" tailscale status
if test "${AIBO_LAB_FULL:-0}" = 1; then
  docker container rm --force "$core" >/dev/null
  AIBO_TEST_LAB="$label" AIBO_TEST_IP="$ip" node --import tsx tests/stage/hosted.mjs
fi
