#!/usr/bin/env bash
# Never connect acceptance tests to the user's database. Share one disposable
# PG17 instance, with a new empty database for each independent test process.
set -euo pipefail
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 32)
pg=$(docker run --rm -d --tmpfs /var/lib/postgresql/data:rw,size=512m \
  -e POSTGRES_PASSWORD -p 127.0.0.1::5432 postgres:17-alpine)
trap 'docker container rm --force "$pg" >/dev/null' EXIT
for attempt in {1..60}; do
  if docker exec "$pg" pg_isready -q -U postgres -h 127.0.0.1; then break; fi
  test "$attempt" != 60 || exit 1
  sleep .25
done
address=$(docker port "$pg" 5432/tcp)
[[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]]
export PGPASSWORD="$POSTGRES_PASSWORD"
unset POSTGRES_PASSWORD PGPASSWORD_FILE DATABASE_URL
for suite in db security brain-tools work plane buzz apps-arcadia delegation drive-live documents board-lifecycle companion-actions companion-reports current-subject companion-files mention-recap issue-agenda issue-fields issue-briefing; do
  database="test_${suite//-/_}"
  docker exec "$pg" createdb -U postgres "$database"
  url="postgresql://postgres@$address/$database"
  TEST_DATABASE_URL="$url" WORK_TEST_DATABASE_URL="$url" AIBO_TRACK_G_TEST_DB="$url" WORK_BROWSER=1 \
    node --import tsx --test "apps/core/test/$suite.test.ts"
done
