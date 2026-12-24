#!/usr/bin/env bash
# Never connect tests to the user's database. All tests of the Core run against one disposable
# PostgreSQL 17, where each of them makes a new empty database for itself.
set -euo pipefail
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 32)
pg=$(docker run --rm -d --tmpfs /var/lib/postgresql/data:rw,size=512m \
  -e POSTGRES_PASSWORD -p 127.0.0.1::5432 postgres:17-alpine -c fsync=off -c max_connections=200)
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
TEST_DATABASE_URL="postgresql://postgres@$address/postgres" WORK_BROWSER=1 \
  node --import tsx --import @aibo/words/test/ko --test --test-concurrency=4 apps/core/test/*.test.ts
