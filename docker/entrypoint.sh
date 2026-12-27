#!/bin/sh
# Starts the web app or the worker with the two deployment values (ADR 0003) taken from
# the secrets volume that docker/init.sh filled, then runs the given command.
set -eu

: "${MYARC_KEY_PATH:=/run/myarc-secrets/master-key}"
export MYARC_KEY_PATH

password_file="$(dirname "$MYARC_KEY_PATH")/db-password"
if [ -z "${DATABASE_URL:-}" ] && [ -r "$password_file" ]; then
  DATABASE_URL="postgres://myarc:$(cat "$password_file")@db:5432/myarc"
  export DATABASE_URL
fi

exec "$@"
