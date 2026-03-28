#!/usr/bin/env bash
set -euo pipefail

kill_by_pattern() {
  local pattern="$1"
  if pgrep -f "$pattern" >/dev/null 2>&1; then
    pkill -f "$pattern" || true
  fi
}

kill_listeners_on_port() {
  local port="$1"
  local pids
  pids="$(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    kill $pids 2>/dev/null || true
  fi
}

echo "Stopping Fortnite/Wine processes..."
kill_by_pattern "FortniteClient-Win64-Shipping.exe"
kill_by_pattern "FortniteClient-Win64-Shipping_EAC.exe"
kill_by_pattern "FortniteLauncher.exe"

echo "Stopping Lawin backend/proxy listeners..."
kill_by_pattern "lawin_https_proxy.js"
kill_by_pattern "/LawinServer/index.js"
kill_listeners_on_port 3551
kill_listeners_on_port 443
kill_listeners_on_port 80

if [[ "${KILL_WINESERVER:-0}" == "1" ]]; then
  echo "Stopping wineserver processes..."
  kill_by_pattern "wineserver"
fi

echo "Done."
