#!/bin/sh
# Checks P0-02 and P0-15 against a real Docker daemon (run by CI): a fresh
# `docker compose up -d` generates the secrets, applies the migrations before the web app
# serves, starts the worker once they are applied, and serves the app; removing the
# containers but keeping the volumes keeps the data, the key and the password; and (P0-14)
# `docker compose run --rm worker backup` writes an archive with the dump, uploads and key.
# Removes everything it created.
# Usage: docker/check-volumes.sh  (from the repository root)
set -eu

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-myarc-volume-check}"
compose() { docker compose "$@"; }
fail() { echo "FAIL: $*" >&2; compose logs --no-color >&2 || true; exit 1; }
work=""
cleanup() { compose down --volumes --remove-orphans >/dev/null 2>&1 || true; [ -z "$work" ] || rm -rf "$work"; }
trap cleanup EXIT

fingerprint() {
  compose exec -T web sh -c 'sha256sum /run/myarc-secrets/master-key /run/myarc-secrets/db-password'
}
db() { compose exec -T db psql -U myarc -d myarc -v ON_ERROR_STOP=1 -tAc "$1"; }
applied_migrations() {
  compose exec -T db psql -U myarc -d myarc -tAc 'select count(*) from drizzle.__drizzle_migrations'
}
check_app() {
  curl -fsS -o /dev/null http://localhost:3000/ || fail "the web app does not answer on port 3000"
  # The web container applied the migrations at start (over TCP with the generated
  # password), before the server logged that it was ready.
  web_log="$(compose logs --no-color --no-log-prefix web)"
  applied="$(printf '%s\n' "$web_log" | grep -n 'Database migrations applied.' | tail -1 | cut -d: -f1)"
  ready="$(printf '%s\n' "$web_log" | grep -n 'Ready' | tail -1 | cut -d: -f1)"
  [ -n "$applied" ] || fail "the web container did not apply the migrations at start"
  [ -n "$ready" ] && [ "$applied" -lt "$ready" ] || fail "the web server started before the migrations were applied"
  # The worker has no healthcheck, so give it a few seconds to log that it started.
  tries=0
  until compose logs --no-color --no-log-prefix worker | grep -q 'Worker started.'; do
    tries=$((tries + 1))
    [ "$tries" -lt 30 ] || fail "the worker did not start"
    sleep 1
  done
}

cleanup
work="$(mktemp -d)"
docker compose version
echo "== Build the image from this checkout, not the published one"
compose build
echo "== First start"
compose up -d --wait --wait-timeout 300 web worker || fail "docker compose up -d did not become healthy"
compose ps
check_app
first_keys="$(fingerprint)"
first_count="$(applied_migrations)"
[ "$first_count" -eq "$(ls drizzle/*.sql | wc -l)" ] || fail "the migrations were not all recorded at start"
echo "Migrations recorded: $first_count"

echo "== Remove the containers, keep the volumes"
compose down
compose up -d --wait --wait-timeout 300 web worker || fail "the second start did not become healthy"
check_app
[ "$(fingerprint)" = "$first_keys" ] || fail "the master key or database password changed"
[ "$(applied_migrations)" = "$first_count" ] || fail "the recorded migrations changed"

echo "== Back up (P0-14)"
db "insert into club (name) values ('Sample Radio Club'), ('N0CALL Club')" >/dev/null
db "insert into setting (club_id, key, value) select id, 'club.timeZone', '\"America/Phoenix\"' from club" >/dev/null
compose exec -T worker sh -c 'echo "sample upload" > /var/lib/myarc/uploads/logo.txt'
compose run --rm -T worker backup || fail "docker compose run --rm worker backup failed"
file="$(compose exec -T worker ls /var/lib/myarc/backups | grep '^myarc-backup-.*\.tar\.gz$' | tail -1)"
[ -n "$file" ] || fail "no backup archive in the backups volume"
compose cp "worker:/var/lib/myarc/backups/$file" "$work/$file"
tar -tzf "$work/$file" | grep -Eq '^(\./)?database\.dump$' || fail "the archive has no database dump"
tar -tzf "$work/$file" | grep -Eq '^uploads/logo\.txt$' || fail "the archive has no uploads"
tar -tzf "$work/$file" | grep -Eq '^master-key$' || fail "the archive has no master key"

echo "PASS: migrations ran at start; data, master key and database password survived recreating the containers; the worker wrote a backup"
