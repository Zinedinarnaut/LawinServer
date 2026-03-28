#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EMULATOR_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
DEFAULT_EXE="$HOME/Downloads/Fortnite 3.1/Fortnite/FortniteGame/Binaries/Win64/FortniteClient-Win64-Shipping.exe"
FORTNITE_EXE="${1:-$DEFAULT_EXE}"
shift || true
EXTRA_ARGS=("$@")

CLIENT_INJECT_DELAY_SECONDS="${CLIENT_INJECT_DELAY_SECONDS:-8}"
CLIENT_INJECT_AUTH_FIRST="${CLIENT_INJECT_AUTH_FIRST:-1}"
CLIENT_INJECT_MEMORY="${CLIENT_INJECT_MEMORY:-1}"
CLIENT_INJECT_GAMESERVER="${CLIENT_INJECT_GAMESERVER:-0}"
CLIENT_AUTH_DLL="${CLIENT_AUTH_DLL:-$EMULATOR_ROOT/Reboot-Launcher/gui/dependencies/dlls/sinum.dll}"
CLIENT_MEMORY_DLL="${CLIENT_MEMORY_DLL:-$EMULATOR_ROOT/Reboot-Launcher/gui/dependencies/dlls/memory.dll}"
CLIENT_GAMESERVER_DLL="${CLIENT_GAMESERVER_DLL:-}"

echo "Launching client process..."
if [[ "${#EXTRA_ARGS[@]}" -gt 0 ]]; then
  "$SCRIPT_DIR/macos_launch_fortnite_110.sh" "$FORTNITE_EXE" "${EXTRA_ARGS[@]}" &
else
  "$SCRIPT_DIR/macos_launch_fortnite_110.sh" "$FORTNITE_EXE" &
fi
CLIENT_LAUNCH_PID=$!

echo "Waiting ${CLIENT_INJECT_DELAY_SECONDS}s before injecting client process..."
sleep "$CLIENT_INJECT_DELAY_SECONDS"

if ! kill -0 "$CLIENT_LAUNCH_PID" 2>/dev/null; then
  echo "Client exited before injection."
  wait "$CLIENT_LAUNCH_PID" || true
  exit 1
fi

if [[ "$CLIENT_INJECT_AUTH_FIRST" == "1" ]]; then
  if [[ -f "$CLIENT_AUTH_DLL" ]]; then
    echo "Injecting auth DLL into client process..."
    INJECT_DLL_PATH="$CLIENT_AUTH_DLL" "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
    sleep 1
  else
    echo "Auth DLL not found at $CLIENT_AUTH_DLL. Continuing without it."
  fi
fi

if [[ "$CLIENT_INJECT_MEMORY" == "1" ]]; then
  if [[ -f "$CLIENT_MEMORY_DLL" ]]; then
    echo "Injecting memory DLL into client process..."
    INJECT_DLL_PATH="$CLIENT_MEMORY_DLL" "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
    sleep 1
  else
    echo "Memory DLL not found at $CLIENT_MEMORY_DLL. Continuing without it."
  fi
fi

if [[ "$CLIENT_INJECT_GAMESERVER" == "1" ]]; then
  echo "Injecting Project Reboot DLL into client process..."
  if [[ -n "$CLIENT_GAMESERVER_DLL" ]]; then
    INJECT_DLL_PATH="$CLIENT_GAMESERVER_DLL" "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
  else
    "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
  fi
else
  echo "Skipping client Project Reboot DLL injection (recommended for playable client)."
fi

wait "$CLIENT_LAUNCH_PID"
