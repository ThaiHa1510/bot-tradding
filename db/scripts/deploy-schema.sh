#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
source "$SCRIPT_DIR/common.sh"

load_env
require_psql
build_psql_args

echo "Applying schema: $SCHEMA_FILE"
run_psql_file "$SCHEMA_FILE"
echo "Schema applied successfully."
