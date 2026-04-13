#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCHEMA_FILE="$ROOT_DIR/db/schema.sql"
MIGRATIONS_DIR="$ROOT_DIR/db/migrations"

load_env() {
  if [[ -f "$ROOT_DIR/.env" ]]; then
    # shellcheck disable=SC1090
    source "$ROOT_DIR/.env"
  fi
}

require_psql() {
  if ! command -v psql >/dev/null 2>&1; then
    echo "psql is required but not installed." >&2
    exit 1
  fi
}

build_psql_args() {
  if [[ -n "${DATABASE_URL:-}" ]]; then
    PSQL_ARGS=( "$DATABASE_URL" )
  else
    : "${DB_HOST:=127.0.0.1}"
    : "${DB_PORT:=5432}"
    : "${DB_USER:=postgres}"
    : "${DB_PASSWORD:=postgres}"
    : "${DB_NAME:=openclaw_oms}"
    export PGPASSWORD="$DB_PASSWORD"
    PSQL_ARGS=( -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" )
  fi
}

run_psql_file() {
  local file="$1"
  psql "${PSQL_ARGS[@]}" -v ON_ERROR_STOP=1 -f "$file"
}
