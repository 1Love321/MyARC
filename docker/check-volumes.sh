#!/bin/sh
# Checks P0-02 and P0-15 against a real Docker daemon (run by CI): a fresh
# `docker compose up -d` generates the secrets, applies the migrations before the web app
# serves, starts the worker once they are applied, and serves the app; removing the
# containers but keeping the volumes keeps the data, the key and the password; and (P0-14)
# `docker compose run --rm worker backup` writes an archive with the dump, uploads and key,
# and a backup restored into a fresh install brings back the same rows, uploads and master key;
# and the copy command in docs/operations/backup.md gives the same folder when run twice (#104).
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
# Row counts of every table and the club and setting rows themselves.
data_state() {
  db "select string_agg(format('%s=%s', t, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %s', t), false, true, '')))[1]), ' ' order by t)
      from (select table_schema || '.' || table_name as t from information_schema.tables
            where table_schema in ('public', 'drizzle') and table_type = 'BASE TABLE') tables"
  db "select json_agg(c order by id) from (select id, name, created_at from club) c"
  db "select json_agg(s order by club_id, key) from (select club_id, key, value from setting) s"
}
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

echo "== Back up, reinstall from scratch, restore (P0-14)"
db "insert into club (name) values ('Sample Radio Club'), ('N0CALL Club')" >/dev/null
db "insert into setting (club_id, key, value) select id, 'club.timeZone', '\"America/Phoenix\"' from club" >/dev/null
compose exec -T worker sh -c 'echo "sample upload" > /var/lib/myarc/uploads/logo.txt'
before="$(data_state)"
echo "$before"
compose run --rm -T worker backup || fail "docker compose run --rm worker backup failed"
file="$(compose exec -T worker ls /var/lib/myarc/backups | grep '^myarc-backup-.*\.tar\.gz$' | tail -1)"
[ -n "$file" ] || fail "no backup archive in the backups volume"
compose cp "worker:/var/lib/myarc/backups/$file" "$work/$file"
tar -tzf "$work/$file" | grep -Eq '^(\./)?database\.dump$' || fail "the archive has no database dump"
tar -tzf "$work/$file" | grep -Eq '^uploads/logo\.txt$' || fail "the archive has no uploads"
tar -tzf "$work/$file" | grep -Eq '^master-key$' || fail "the archive has no master key"

echo "== The documented copy command gives the same result when run twice (#104)"
copy_cmd="$(grep -m1 '^docker compose cp worker:/var/lib/myarc/backups' docs/operations/backup.md)" || fail "docs/operations/backup.md has no copy command"
sed 's/^ *//' docs/install.md | grep -qxF "$copy_cmd" || fail "docs/install.md and docs/operations/backup.md copy backups with different commands"
mkdir "$work/copy"
for run in 1 2; do (compose_file="$PWD/docker-compose.yml" && cd "$work/copy" && COMPOSE_FILE="$compose_file" sh -c "$copy_cmd") || fail "the copy command failed on run $run"; done
[ "$(ls -A "$work/copy/myarc-backups")" = "$(compose exec -T worker ls -A /var/lib/myarc/backups)" ] || fail "running the copy command twice nested a folder: $(ls -AR "$work/copy/myarc-backups")"

compose down --volumes
compose up -d --wait --wait-timeout 300 web worker || fail "the fresh install did not become healthy"
[ "$(db 'select count(*) from club')" = 0 ] || fail "the fresh install already has clubs"
[ "$(fingerprint)" != "$first_keys" ] || fail "the fresh install has the old master key"
compose cp "$work/$file" "worker:/var/lib/myarc/backups/$file"
compose stop web worker
compose run --rm -T worker restore "$file" || fail "docker compose run --rm worker restore failed"
compose up -d --wait --wait-timeout 300 web worker || fail "MyARC did not start after the restore"
check_app
[ "$(data_state)" = "$before" ] || fail "the restored rows differ: $(data_state)"
[ "$(compose exec -T web sha256sum /run/myarc-secrets/master-key)" = "$(printf '%s\n' "$first_keys" | grep master-key)" ] || fail "the master key was not restored"
[ "$(compose exec -T worker cat /var/lib/myarc/uploads/logo.txt)" = "sample upload" ] || fail "the uploads were not restored"
compose logs --no-color --no-log-prefix worker | grep -q 'Backups scheduled.' || fail "the worker did not schedule backups"

echo "PASS: migrations ran at start; data, master key and database password survived recreating the containers; a backup restored into a fresh install"
