#!/usr/bin/env bash
# Manage tablets: ./tablet.sh add tablet-1 | list | rotate tablet-1 | disable tablet-1 | enable tablet-1
# Pairing links point at this laptop's HTTPS address.
set -euo pipefail
cd "$(dirname "$0")/backend"
export PATH="$HOME/.local/bin:$PATH" HTTPS_PORT=${HTTPS_PORT:-4443}
exec npx --no-install tsx src/cli/tablet.ts "$@"
