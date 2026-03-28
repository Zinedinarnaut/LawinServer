#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

cd "$PROJECT_ROOT"

if [[ ! -d node_modules ]]; then
  npm install
fi

if [[ -x "$PROJECT_ROOT/scripts/macos_apply_lawin_hosts.sh" ]]; then
  echo "Applying Lawin host redirects..."
  "$PROJECT_ROOT/scripts/macos_apply_lawin_hosts.sh" || true
fi

if [[ ! -f "$PROJECT_ROOT/certs/lawin-server.crt" || ! -f "$PROJECT_ROOT/certs/lawin-server.key" ]]; then
  echo "TLS certs missing. Run: ./scripts/macos_generate_lawin_certs.sh"
  exit 1
fi

cleanup() {
  if [[ -n "${LAWIN_PID:-}" ]]; then
    kill "$LAWIN_PID" >/dev/null 2>&1 || true
  fi
  if [[ -n "${PROXY_PID:-}" ]]; then
    kill "$PROXY_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

echo "Starting Lawin backend on 3551..."
npm start &
LAWIN_PID=$!

sleep 1

echo "Starting HTTPS bridge on 443 -> 3551..."
node "$PROJECT_ROOT/scripts/lawin_https_proxy.js" &
PROXY_PID=$!

wait "$LAWIN_PID" "$PROXY_PID"
