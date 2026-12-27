#!/bin/sh
# Checks P0-02 against a real Docker daemon (run by CI): a fresh `docker compose up -d`
# generates the secrets and serves the app; removing the containers but keeping the
# volumes keeps the data, the key and the password. Removes everything it created.
# Usage: docker/check-volumes.sh  (from the repository root)
set -eu

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-myarc-volume-check}"
compose() { docker compose "$@"; }
fail() { echo "FAIL: $*" >&2; compose logs --no-color >&2 || true; exit 1; }
cleanup() { compose down --volumes --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT

fingerprint() {
  compose exec -T web sh -c 'sha256sum /run/myarc-secrets/master-key /run/myarc-secrets/db-password'
}
applied_migrations() {
  compose exec -T db psql -U myarc -d myarc -tAc 'select count(*) from drizzle.__drizzle_migrations'
}
check_app() {
  curl -fsS -o /dev/null http://localhost:3000/ || fail "the web app does not answer on port 3000"
  # Migrations connect over TCP with the generated password, through the entrypoint.
  compose exec -T web myarc-entrypoint node src/db/migrate.ts || fail "the web container cannot reach the database"
}

cleanup
docker compose version
echo "== Build the image from this checkout, not the published one"
compose build
echo "== First start"
compose up -d --wait --wait-timeout 300 web worker || fail "docker compose up -d did not become healthy"
compose ps
check_app
first_keys="$(fingerprint)"
first_count="$(applied_migrations)"
[ "$first_count" -gt 0 ] || fail "no migrations were recorded"
echo "Migrations recorded: $first_count"

echo "== Remove the containers, keep the volumes"
compose down
compose up -d --wait --wait-timeout 300 web worker || fail "the second start did not become healthy"
check_app
[ "$(fingerprint)" = "$first_keys" ] || fail "the master key or database password changed"
[ "$(applied_migrations)" = "$first_count" ] || fail "the recorded migrations changed"

echo "PASS: data, master key and database password survived recreating the containers"
