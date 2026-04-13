#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

"$SCRIPT_DIR/deploy-schema.sh"
"$SCRIPT_DIR/migrate.sh"

echo "Database deploy completed (schema + migrations)."
