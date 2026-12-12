#!/usr/bin/env bash
# Starts all three services for development. Ctrl+C stops them all.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.local/bin:$PATH"
[ -f "$ROOT/.env" ] || { echo "Missing .env — run: cp .env.example .env"; exit 1; }

# Stop the whole process group, including npm's child processes (next, tsx).
cleanup() { trap - EXIT INT TERM; kill -TERM 0 2>/dev/null || true; wait 2>/dev/null || true; }
trap cleanup EXIT INT TERM

(cd "$ROOT/ai-service" && exec .venv/bin/python main.py) &
(cd "$ROOT/backend" && exec npm run dev) &
(cd "$ROOT/frontend" && exec npm run dev) &

echo "ai-service: http://127.0.0.1:8001  backend: :4000  frontend: :3000"
wait -n
