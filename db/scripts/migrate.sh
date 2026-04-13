#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
source "$SCRIPT_DIR/common.sh"

load_env
require_psql
build_psql_args

echo "Ensuring migration table exists..."
psql "${PSQL_ARGS[@]}" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
SQL

shopt -s nullglob
files=( "$MIGRATIONS_DIR"/*.sql )
if [[ ${#files[@]} -eq 0 ]]; then
  echo "No migration files found in $MIGRATIONS_DIR"
  exit 0
fi

for file in "${files[@]}"; do
  version="$(basename "$file")"
  exists="$(
    psql "${PSQL_ARGS[@]}" -tA -v ON_ERROR_STOP=1 \
      -c "SELECT 1 FROM schema_migrations WHERE version = '$version' LIMIT 1;"
  )"

  if [[ "$exists" == "1" ]]; then
    echo "Skipping already applied migration: $version"
    continue
  fi

  echo "Applying migration: $version"
  run_psql_file "$file"
  psql "${PSQL_ARGS[@]}" -v ON_ERROR_STOP=1 \
    -c "INSERT INTO schema_migrations(version) VALUES ('$version');"
done

echo "Migrations completed."
