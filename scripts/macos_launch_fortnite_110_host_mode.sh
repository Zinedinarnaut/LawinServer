#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EMULATOR_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
DEFAULT_EXE="$HOME/Downloads/Fortnite 3.1/Fortnite/FortniteGame/Binaries/Win64/FortniteClient-Win64-Shipping.exe"
FORTNITE_EXE="${1:-$DEFAULT_EXE}"
shift || true
CLIENT_EXTRA_ARGS=("$@")
CLIENT_AUTO_LAUNCH="${CLIENT_AUTO_LAUNCH:-1}"
CLIENT_INJECT_REBOOT="${CLIENT_INJECT_REBOOT:-0}"
HOST_INJECT_DELAY_SECONDS="${HOST_INJECT_DELAY_SECONDS:-2}"
HOST_INJECT_AUTH_FIRST="${HOST_INJECT_AUTH_FIRST:-1}"
HOST_AUTH_DLL="${HOST_AUTH_DLL:-$EMULATOR_ROOT/Reboot-Launcher/gui/dependencies/dlls/sinum.dll}"
HOST_INJECT_MEMORY="${HOST_INJECT_MEMORY:-1}"
HOST_MEMORY_DLL="${HOST_MEMORY_DLL:-$EMULATOR_ROOT/Reboot-Launcher/gui/dependencies/dlls/memory.dll}"
HOST_GAMESERVER_DLL="${HOST_GAMESERVER_DLL:-}"
HOST_GAMESERVER_PORT="${HOST_GAMESERVER_PORT:-7777}"
HOST_LOGIN_WAIT_SECONDS="${HOST_LOGIN_WAIT_SECONDS:-60}"
HOST_SERVER_WAIT_SECONDS="${HOST_SERVER_WAIT_SECONDS:-90}"
HOST_STABLE_SECONDS="${HOST_STABLE_SECONDS:-5}"
HOST_LOG="${HOST_LOG:-/tmp/reboot_host.log}"
HOST_HEADLESS="${HOST_HEADLESS:-1}"
HOST_USERNAME="${HOST_USERNAME:-host}"
HOST_PASSWORD="${HOST_PASSWORD:-}"
HOST_AUTH_TYPE="${HOST_AUTH_TYPE:-epic}"
REBOOT_FLTOKEN="${FORTNITE_FLTOKEN:-3db3ba5dcbd2e16703f3978d}"
REBOOT_CALDERA="${FORTNITE_CALDERA:-eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJhY2NvdW50X2lkIjoiYmU5ZGE1YzJmYmVhNDQwN2IyZjQwZWJhYWQ4NTlhZDQiLCJnZW5lcmF0ZWQiOjE2Mzg3MTcyNzgsImNhbGRlcmFHdWlkIjoiMzgxMGI4NjMtMmE2NS00NDU3LTliNTgtNGRhYjNiNDgyYTg2IiwiYWNQcm92aWRlciI6IkVhc3lBbnRpQ2hlYXQiLCJub3RlcyI6IiIsImZhbGxiYWNrIjpmYWxzZX0.VAWQB67RTxhiWOxx7DBjnzDnXyyEnX7OljJm-j2d88G_WgwQ9wrE6lwMEHZHjBd1ISJdUO1UVUqkfLdU5nofBQ}"
WHISKY_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Whisky/Libraries/Wine/bin/wine64"
WHISKY_BOTTLES_DIR="$HOME/Library/Containers/com.isaacmarovitz.Whisky/Bottles"
VECTOR_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Vector/Libraries/Wine/bin/wine64"
VECTOR_BOTTLES_DIR="$HOME/Library/Containers/com.isaacmarovitz.Vector/Bottles"

pick_bottle_with_latest_fortnite_log() {
  local bottles_dir="$1"
  local best_bottle=""
  local best_mtime=0
  local bottle log_path mtime
  [[ -d "$bottles_dir" ]] || return 0
  for bottle in "$bottles_dir"/*; do
    [[ -d "$bottle" ]] || continue
    while IFS= read -r log_path; do
      mtime="$(stat -f %m "$log_path" 2>/dev/null || echo 0)"
      if [[ "$mtime" =~ ^[0-9]+$ ]] && (( mtime > best_mtime )); then
        best_mtime="$mtime"
        best_bottle="$bottle"
      fi
    done < <(find "$bottle/drive_c/users" -type f -path '*/AppData/Local/FortniteGame/Saved/Logs/FortniteGame.log' 2>/dev/null)
  done
  echo "$best_bottle"
}

sanitize_username() {
  local input="$1"
  local fallback="$2"
  local cleaned
  cleaned="$(echo -n "$input" | tr -cd '[:alnum:]')"
  if [[ -z "$cleaned" ]]; then
    cleaned="$fallback"
  fi
  echo "$cleaned"
}

pick_wine_bin_for_prefix() {
  local prefix="$1"
  if [[ "$prefix" == *"/com.isaacmarovitz.Whisky/Bottles/"* && -x "$WHISKY_WINE" ]]; then
    echo "$WHISKY_WINE"
    return 0
  fi
  if [[ "$prefix" == *"/com.isaacmarovitz.Vector/Bottles/"* && -x "$VECTOR_WINE" ]]; then
    echo "$VECTOR_WINE"
    return 0
  fi
  return 0
}

if [[ ! -f "$FORTNITE_EXE" ]]; then
  echo "Fortnite executable not found: $FORTNITE_EXE"
  echo "Pass the EXE path explicitly:"
  echo "  $0 \"/absolute/path/to/FortniteClient-Win64-Shipping.exe\""
  exit 1
fi

if [[ -z "${WINE_BIN:-}" ]]; then
  matched_wine=""
  if [[ -n "${WINEPREFIX:-}" ]]; then
    matched_wine="$(pick_wine_bin_for_prefix "$WINEPREFIX")"
  fi
  if [[ -n "$matched_wine" ]]; then
    WINE_BIN="$matched_wine"
  elif [[ -x "$WHISKY_WINE" ]]; then
    WINE_BIN="$WHISKY_WINE"
  elif [[ -x "$VECTOR_WINE" ]]; then
    WINE_BIN="$VECTOR_WINE"
  elif [[ -x "/opt/homebrew/bin/wine64" ]]; then
    WINE_BIN="/opt/homebrew/bin/wine64"
  else
    WINE_BIN="$(command -v wine64 || true)"
  fi
fi

if [[ -z "$WINE_BIN" ]]; then
  echo "wine64 was not found in PATH."
  echo "Install/configure Whisky or Wine, then rerun this script."
  exit 1
fi

if [[ -z "${WINEPREFIX:-}" ]]; then
  for BOTTLES_DIR in "$WHISKY_BOTTLES_DIR" "$VECTOR_BOTTLES_DIR"; do
    [[ -d "$BOTTLES_DIR" ]] || continue
    bottles=()
    while IFS= read -r line; do
      bottles+=("$line")
    done < <(find "$BOTTLES_DIR" -mindepth 1 -maxdepth 1 -type d | sort)
    if [[ "${#bottles[@]}" -eq 1 ]]; then
      export WINEPREFIX="${bottles[0]}"
      echo "Using bottle: $WINEPREFIX"
      break
    elif [[ "${#bottles[@]}" -gt 1 ]]; then
      auto_bottle="$(pick_bottle_with_latest_fortnite_log "$BOTTLES_DIR")"
      if [[ -n "$auto_bottle" ]]; then
        export WINEPREFIX="$auto_bottle"
        echo "Using most recently active bottle: $WINEPREFIX"
        break
      fi
      echo "Multiple bottles found in $BOTTLES_DIR. Set WINEPREFIX explicitly."
      break
    fi
  done
fi

if [[ -z "${WINEPREFIX:-}" ]]; then
  echo "WINEPREFIX is not set and no single bottle was auto-detected."
  echo "Set WINEPREFIX manually and retry."
  exit 1
fi

if [[ -n "${WINEPREFIX:-}" ]]; then
  matched_wine="$(pick_wine_bin_for_prefix "$WINEPREFIX")"
  if [[ -n "$matched_wine" && "${WINE_BIN:-}" != "$matched_wine" ]]; then
    echo "Using Wine binary matched to bottle: $matched_wine"
    WINE_BIN="$matched_wine"
  fi
fi

# Keep child launcher scripts on the same Wine binary/prefix used for host.
export WINE_BIN
export WINEPREFIX

if [[ "${LAWIN_SKIP_HOSTS_UPDATE:-0}" != "1" && -x "$SCRIPT_DIR/macos_apply_lawin_hosts.sh" ]]; then
  "$SCRIPT_DIR/macos_apply_lawin_hosts.sh" || true
fi

EXE_DIR="$(cd "$(dirname "$FORTNITE_EXE")" && pwd)"
EXE_NAME="$(basename "$FORTNITE_EXE")"

echo "Launching dedicated host process..."
rm -f "$HOST_LOG"
HOST_USERNAME="$(sanitize_username "$HOST_USERNAME" "Host")"
if [[ -z "$HOST_PASSWORD" ]]; then
  HOST_USERNAME="${HOST_USERNAME}@projectreboot.dev"
  HOST_PASSWORD="Rebooted"
fi
host_args=(
  -epicapp=Fortnite
  -epicenv=Prod
  -epiclocale=en-us
  -epicportal
  -skippatchcheck
  -nobe
  -fromfl=eac
  "-fltoken=${REBOOT_FLTOKEN}"
  "-caldera=${REBOOT_CALDERA}"
  "-AUTH_LOGIN=${HOST_USERNAME}"
  "-AUTH_PASSWORD=${HOST_PASSWORD}"
  "-AUTH_TYPE=${HOST_AUTH_TYPE}"
  -nosplash
  -nosound
)
if [[ "$HOST_HEADLESS" == "1" ]]; then
  host_args+=(-nullrhi)
fi
pushd "$EXE_DIR" >/dev/null
nohup "$WINE_BIN" "$EXE_NAME" "${host_args[@]}" >>"$HOST_LOG" 2>&1 < /dev/null &
HOST_PID=$!
disown "$HOST_PID" 2>/dev/null || true
popd >/dev/null
echo "Host process PID: $HOST_PID"

echo "Waiting ${HOST_INJECT_DELAY_SECONDS}s before injecting host process..."
sleep "$HOST_INJECT_DELAY_SECONDS"
if [[ "$HOST_INJECT_AUTH_FIRST" == "1" ]]; then
  if [[ -f "$HOST_AUTH_DLL" ]]; then
    echo "Injecting auth DLL into dedicated host process..."
    INJECT_DLL_PATH="$HOST_AUTH_DLL" "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
    sleep 1
  else
    echo "Auth DLL not found at $HOST_AUTH_DLL. Continuing without it."
  fi
fi

echo "Waiting for host login completion before game-server injection..."
host_logged_in=0
for ((i = 0; i < HOST_LOGIN_WAIT_SECONDS; i++)); do
  if [[ -f "$HOST_LOG" ]] && rg -q "\\[UOnlineAccountCommon::ContinueLoggingIn\\].*Completed|\\[UOnlineAccountCommon::ContinueLoggingIn\\].*\\(QueryProfile\\)|HandleFullProfileUpdate Complete" "$HOST_LOG"; then
    host_logged_in=1
    break
  fi
  sleep 1
done

if [[ "$host_logged_in" != "1" ]]; then
  echo "Host did not complete login in time."
  echo "Recent host log:"
  tail -n 120 "$HOST_LOG" || true
  exit 1
fi

if [[ "$HOST_INJECT_MEMORY" == "1" ]]; then
  if [[ -f "$HOST_MEMORY_DLL" ]]; then
    echo "Injecting memory DLL into dedicated host process..."
    INJECT_DLL_PATH="$HOST_MEMORY_DLL" "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
    sleep 1
  else
    echo "Memory DLL not found at $HOST_MEMORY_DLL. Continuing without it."
  fi
fi

echo "Injecting Project Reboot DLL into dedicated host process..."
if [[ -n "$HOST_GAMESERVER_DLL" ]]; then
  INJECT_DLL_PATH="$HOST_GAMESERVER_DLL" "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
else
  "$SCRIPT_DIR/macos_inject_reboot_gameserver.sh"
fi

echo "Waiting for host game server to listen on UDP ${HOST_GAMESERVER_PORT}..."
host_ready=0
for ((i = 0; i < HOST_SERVER_WAIT_SECONDS; i++)); do
  if ! kill -0 "$HOST_PID" 2>/dev/null; then
    echo "Host process exited before opening UDP ${HOST_GAMESERVER_PORT}."
    break
  fi

  if lsof -nP -iUDP:"$HOST_GAMESERVER_PORT" 2>/dev/null | rg -q "UDP"; then
    host_ready=1
    break
  fi
  sleep 1
done

if [[ "$host_ready" == "1" && "$HOST_STABLE_SECONDS" -gt 0 ]]; then
  for ((i = 0; i < HOST_STABLE_SECONDS; i++)); do
    if ! kill -0 "$HOST_PID" 2>/dev/null; then
      echo "Host process exited during stability check."
      host_ready=0
      break
    fi
    if ! lsof -nP -iUDP:"$HOST_GAMESERVER_PORT" 2>/dev/null | rg -q "UDP"; then
      echo "UDP ${HOST_GAMESERVER_PORT} closed during stability check."
      host_ready=0
      break
    fi
    sleep 1
  done
fi

if [[ "$host_ready" != "1" ]]; then
  echo "Host did not open UDP ${HOST_GAMESERVER_PORT} in time."
  echo "Recent host log:"
  tail -n 120 "$HOST_LOG" || true
  exit 1
fi

if [[ "$CLIENT_AUTO_LAUNCH" == "1" ]]; then
  echo "Launching client after host injection..."
  client_launcher="$SCRIPT_DIR/macos_launch_fortnite_110.sh"
  if [[ "$CLIENT_INJECT_REBOOT" == "1" ]]; then
    client_launcher="$SCRIPT_DIR/macos_launch_fortnite_110_with_reboot.sh"
  fi
  if [[ "${#CLIENT_EXTRA_ARGS[@]}" -gt 0 ]]; then
    "$client_launcher" "$FORTNITE_EXE" "${CLIENT_EXTRA_ARGS[@]}"
  else
    "$client_launcher" "$FORTNITE_EXE"
  fi
else
  echo "Host is running and injected."
  echo "Launch your playable client separately with:"
  echo "  ./scripts/macos_launch_fortnite_110.sh \"$FORTNITE_EXE\""
fi
