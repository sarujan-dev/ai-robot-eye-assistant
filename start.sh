#!/usr/bin/env bash
# Starts the whole assistant on this laptop with one command.
#
#   ./start.sh            build what is missing, then start the AI service and the HTTPS backend
#   ./start.sh --rebuild  rebuild the backend and the tablet app first (after updating the code)
#
# Tablets:  setup page  http://<laptop-ip>:4080   (install the certificate once)
#           app         https://<laptop-ip>:4443
# Ctrl+C stops everything. Logs: logs/ai-service.log, logs/backend.log
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(pwd)
export PATH="$HOME/.local/bin:$PATH"
HTTPS_PORT=${HTTPS_PORT:-4443}
SETUP_PORT=${SETUP_PORT:-4080}
AI_PORT=${AI_PORT:-8001}
REBUILD=0; [[ ${1:-} == --rebuild ]] && REBUILD=1

say()  { printf '\033[1;36m▶ %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# ── Checks ────────────────────────────────────────────────────────────────────
command -v node >/dev/null || fail "Node.js is not installed."
ls frontend/public/kws/sherpa-onnx-wasm-kws-main.wasm >/dev/null 2>&1 || fail "Wake-word engine missing: scripts/wakeword/install-kws-assets.sh (see docs/WAKE_WORD_SETUP.md)."
command -v claude >/dev/null || fail "The Claude Code CLI is not installed (answers need it). See docs/SETUP.md."
[[ -x ai-service/.venv/bin/python ]] || fail "AI service environment missing: see docs/SETUP.md (uv venv + pip install)."
[[ -d models/whisper-small ]] || fail "Speech model missing: ai-service/.venv/bin/python ai-service/scripts/download_models.py whisper small"
ls models/piper/*.onnx >/dev/null 2>&1 || fail "Voice models missing: see docs/SETUP.md (download_models.py piper ...)."
[[ -d backend/node_modules && -d frontend/node_modules ]] || fail "Dependencies missing: run 'npm install' in backend/ and frontend/."
for p in $HTTPS_PORT $SETUP_PORT $AI_PORT; do
  if ss -ltn "sport = :$p" | grep -q LISTEN; then fail "Port $p is already in use (is the assistant already running? check with: ss -ltnp | grep :$p)"; fi
done

# ── Certificates and builds ──────────────────────────────────────────────────
if [[ ! -f certs/server.crt ]]; then say "Creating HTTPS certificates"; scripts/make-certs.sh; fi
LAN_IP=$(ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1 | grep -E '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' | head -1 || true)
if [[ -n $LAN_IP ]] && ! openssl x509 -in certs/server.crt -noout -ext subjectAltName | grep -q "IP Address:$LAN_IP\b"; then
  say "This laptop's address changed to $LAN_IP: re-issuing the HTTPS certificate (tablets keep the same CA)"
  scripts/make-certs.sh
fi
if ! openssl x509 -in certs/server.crt -noout -checkend $((14*86400)) >/dev/null; then
  say "HTTPS certificate expires within 14 days: renewing"; scripts/make-certs.sh
fi
if [[ $REBUILD == 1 || ! -f backend/dist/index.js ]]; then say "Building the backend"; (cd backend && npm run --silent build); fi
if [[ $REBUILD == 1 || ! -f frontend/out-build/index.html ]]; then say "Building the tablet app"; (cd frontend && npm run --silent build:static >/dev/null); fi
say "Applying database migrations"; (cd backend && npx --no-install prisma migrate deploy >/dev/null)

# ── Start ────────────────────────────────────────────────────────────────────
mkdir -p logs
PIDS=()
stop() {
  trap - INT TERM EXIT
  say "Stopping"
  for pid in "${PIDS[@]}"; do kill -TERM "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap stop INT TERM EXIT

say "Starting the AI service (speech recognition + voices; about 20 s)"
(cd ai-service && AI_PORT=$AI_PORT exec .venv/bin/python main.py) >logs/ai-service.log 2>&1 &
PIDS+=($!)
for i in $(seq 1 180); do
  curl -sf "http://127.0.0.1:$AI_PORT/health" 2>/dev/null | grep -q '"stt":{"ready":true' && break
  kill -0 "${PIDS[0]}" 2>/dev/null || fail "AI service stopped: see logs/ai-service.log"
  sleep 1
done
curl -sf "http://127.0.0.1:$AI_PORT/health" | grep -q '"stt":{"ready":true' || fail "AI service not ready after 3 minutes: see logs/ai-service.log"

say "Starting the backend (HTTPS)"
ORIGINS="https://localhost:$HTTPS_PORT"; [[ -n $LAN_IP ]] && ORIGINS="$ORIGINS,https://$LAN_IP:$HTTPS_PORT"
(cd backend && NODE_ENV=production PORT=$HTTPS_PORT SETUP_HTTP_PORT=$SETUP_PORT \
  AI_SERVICE_URL="http://127.0.0.1:$AI_PORT" CORS_ORIGINS="$ORIGINS" \
  TLS_CERT_FILE="$ROOT/certs/server.crt" TLS_KEY_FILE="$ROOT/certs/server.key" TLS_CA_FILE="$ROOT/certs/ca.crt" \
  FRONTEND_DIR="$ROOT/frontend/out-build" exec node dist/index.js) >logs/backend.log 2>&1 &
PIDS+=($!)
for i in $(seq 1 30); do
  curl -sf --cacert certs/ca.crt "https://localhost:$HTTPS_PORT/api/health" >/dev/null 2>&1 && break
  kill -0 "${PIDS[1]}" 2>/dev/null || fail "Backend stopped: see logs/backend.log"
  sleep 1
done
curl -sf --cacert certs/ca.crt "https://localhost:$HTTPS_PORT/api/health" >/dev/null || fail "Backend did not start: see logs/backend.log"

HOST=${LAN_IP:-localhost}
cat <<MSG

  ✅ Robot Eye Assistant is running.

  Tablets (same Wi-Fi):
    1. First time only: open  http://$HOST:$SETUP_PORT  and install the certificate.
    2. Add a tablet:          ./tablet.sh add tablet-1     (prints its pairing link)
    3. Open the pairing link on the tablet:  https://$HOST:$HTTPS_PORT/#pair=...

  Logs: logs/ai-service.log, logs/backend.log      Stop: Ctrl+C
MSG
wait -n "${PIDS[@]}" || true
fail "A service stopped unexpectedly: see logs/"
