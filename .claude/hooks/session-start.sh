#!/bin/bash
# Cloud sessions only: the container can restart between turns and leave PostgreSQL stopped,
# which fails every database test. On a developer's computer the database is theirs to run.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}"
export PATH="/root/.local/bin:$PATH"

if command -v pg_lsclusters >/dev/null; then
  pg_lsclusters --no-header | while read -r version cluster _ status _; do
    if [ "$status" = "down" ]; then
      pg_ctlcluster "$version" "$cluster" start
    fi
  done
  for _ in $(seq 1 30); do
    pg_isready -q -h localhost && break
    sleep 1
  done
fi

hashes=node_modules/.session-start.sha256
if ! sha256sum --check --status "$hashes" 2>/dev/null; then
  rm -f "$hashes"
  pnpm install --frozen-lockfile
  sha256sum .claude/hooks/session-start.sh package.json pnpm-lock.yaml pnpm-workspace.yaml patches/* > "$hashes"
fi

# Applies only pending migrations, under the advisory lock from #2, so it is quick when there are none.
pnpm db:migrate
