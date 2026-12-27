#!/bin/sh
# Runs once before the database and the app start (docs/specs/docker.md).
# Generates the database password and the master key into the secrets volume if they
# are missing. It never overwrites a file that exists: losing the key makes every stored
# secret unreadable (ADR 0003), so back up this volume.
set -eu

dir="${1:-/run/myarc-secrets}"
umask 077
mkdir -p "$dir"
chmod 755 "$dir"

# create <name> <mode> <generator>: writes to a temporary file, then links it into place,
# which fails rather than replaces if the file appeared meanwhile.
create() {
  target="$dir/$1"
  if [ -e "$target" ]; then
    if [ ! -s "$target" ]; then
      echo "init: $target is empty. Restore it from a backup or delete it to generate a new one." >&2
      exit 1
    fi
    echo "init: keeping $target"
    return
  fi
  tmp="$(mktemp "$dir/.$1.XXXXXX")"
  "$3" > "$tmp"
  chmod "$2" "$tmp"
  if [ "$(id -u)" = 0 ]; then chown 1000:1000 "$tmp"; fi
  if ln "$tmp" "$target" 2>/dev/null; then
    echo "init: created $target"
  else
    echo "init: keeping $target"
  fi
  rm -f "$tmp"
}

# 24 random bytes as 48 hex characters: safe in a database URL without escaping.
password() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
# 32 random bytes in base64, the format loadMasterKey() reads (src/lib/secrets).
master_key() { head -c 32 /dev/urandom | base64 | tr -d '\n'; }

create db-password 444 password
create master-key 400 master_key
