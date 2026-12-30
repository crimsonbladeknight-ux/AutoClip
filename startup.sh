#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

API_PORT="${AUTOCLIP_API_PORT:-4310}"
WEB_PORT="${AUTOCLIP_WEB_PORT:-5173}"
API_URL="http://127.0.0.1:${API_PORT}"
WEB_URL="http://127.0.0.1:${WEB_PORT}"

API_PID=""
WEB_PID=""

cleanup() {
  echo ""
  echo "Stopping AutoClip..."
  if [[ -n "$WEB_PID" ]] && kill -0 "$WEB_PID" 2>/dev/null; then
    kill "$WEB_PID" 2>/dev/null || true
  fi
  if [[ -n "$API_PID" ]] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
  echo "Stopped."
}
trap cleanup EXIT INT TERM

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node is not installed or not on PATH." >&2
  exit 1
fi

if [[ ! -f "$ROOT_DIR/.env" ]]; then
  echo "WARN: .env not found. Copy .env.example to .env and add your API keys."
fi

if [[ ! -d "$ROOT_DIR/web/node_modules" ]]; then
  echo "Installing web dependencies..."
  npm --prefix "$ROOT_DIR/web" install
fi

wait_for_url() {
  local url="$1"
  local label="$2"
  local retries=30
  for ((i = 1; i <= retries; i++)); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      echo "  [OK] ${label} is ready at ${url}"
      return 0
    fi
    sleep 1
  done
  echo "  [WARN] ${label} did not respond at ${url} within ${retries}s"
  return 1
}

echo "Starting AutoClip locally..."

# 1. Start Backend API + Worker (or reuse if already running)
if curl -fsS "${API_URL}/api/state" >/dev/null 2>&1; then
  echo "  [OK] Backend API already running at ${API_URL}"
else
  echo "  -> Launching Backend API + Worker on ${API_URL}..."
  node --experimental-strip-types "$ROOT_DIR/src/server/index.ts" &
  API_PID=$!
  wait_for_url "${API_URL}/api/state" "Backend API"
fi

# 2. Start Frontend Vite Dashboard (or reuse if already running)
if curl -fsS "${WEB_URL}" >/dev/null 2>&1; then
  echo "  [OK] Frontend Dashboard already running at ${WEB_URL}"
else
  echo "  -> Launching Frontend Dashboard on ${WEB_URL}..."
  npm --prefix "$ROOT_DIR/web" run dev -- --host 127.0.0.1 --port "$WEB_PORT" &
  WEB_PID=$!
  wait_for_url "${WEB_URL}" "Frontend Dashboard"
fi

echo ""
echo "=================================================="
echo "  AutoClip is running!"
echo "  Dashboard: ${WEB_URL}"
echo "  API:       ${API_URL}"
echo "  Press Ctrl+C to stop."
echo "=================================================="

# Open dashboard in default browser
if command -v cmd.exe >/dev/null 2>&1; then
  cmd.exe /c start "" "$WEB_URL" >/dev/null 2>&1 || true
elif command -v open >/dev/null 2>&1; then
  open "$WEB_URL" >/dev/null 2>&1 || true
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$WEB_URL" >/dev/null 2>&1 || true
fi

if [[ -n "$API_PID" || -n "$WEB_PID" ]]; then
  wait
fi
