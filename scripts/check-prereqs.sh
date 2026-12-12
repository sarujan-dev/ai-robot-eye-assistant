#!/usr/bin/env bash
# Re-runs the Phase 0 prerequisite checks. Read-only: installs nothing.
set -u
export PATH="$HOME/.local/bin:$PATH"
ok() { printf "  [ok]   %s\n" "$1"; }
bad() { printf "  [MISS] %s\n" "$1"; FAIL=1; }
FAIL=0
echo "Prerequisites:"
command -v node >/dev/null && ok "node $(node --version)" || bad "node"
command -v npm >/dev/null && ok "npm $(npm --version 2>/dev/null)" || bad "npm"
command -v uv >/dev/null && ok "uv $(uv --version | cut -d' ' -f2)" || bad "uv (curl -LsSf https://astral.sh/uv/install.sh | sh)"
command -v ffmpeg >/dev/null && ok "ffmpeg" || bad "ffmpeg (sudo apt install ffmpeg)"
command -v ffprobe >/dev/null && ok "ffprobe" || bad "ffprobe (comes with ffmpeg)"
command -v openssl >/dev/null && ok "openssl" || bad "openssl"
if command -v claude >/dev/null; then
  ok "claude $(claude --version 2>/dev/null | head -1)"
  claude auth status 2>/dev/null | grep -q '"loggedIn": true' && ok "claude logged in" || bad "claude not logged in (run: claude, then /login)"
else bad "claude CLI"; fi
[ -x "$(dirname "$0")/../ai-service/.venv/bin/python" ] && ok "ai-service venv" || bad "ai-service venv (cd ai-service && uv venv --python 3.12 .venv)"
echo "Hardware:"
echo "  CPU: $(lscpu | sed -n 's/^Model name: *//p')"
echo "  RAM available: $(free -h | awk '/Mem:/{print $7}') of $(free -h | awk '/Mem:/{print $2}')"
command -v nvidia-smi >/dev/null && echo "  GPU: $(nvidia-smi --query-gpu=name,memory.total --format=csv,noheader)" || echo "  GPU: no NVIDIA GPU (CPU inference)"
echo "  Power: $(cat /sys/class/power_supply/*/status 2>/dev/null | head -1) (keep the laptop plugged in)"
exit $FAIL
