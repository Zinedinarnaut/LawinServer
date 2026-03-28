#!/usr/bin/env bash
set -euo pipefail

DEFAULT_EXE="$HOME/Downloads/Fortnite 3.1/Fortnite/FortniteGame/Binaries/Win64/FortniteClient-Win64-Shipping.exe"
FORTNITE_EXE="${1:-$DEFAULT_EXE}"
shift || true
EXTRA_ARGS=("$@")
WHISKY_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Whisky/Libraries/Wine/bin/wine64"
WHISKY_BOTTLES_DIR="$HOME/Library/Containers/com.isaacmarovitz.Whisky/Bottles"
VECTOR_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Vector/Libraries/Wine/bin/wine64"
VECTOR_BOTTLES_DIR="$HOME/Library/Containers/com.isaacmarovitz.Vector/Bottles"
AUTH_TYPE="${FORTNITE_AUTH_TYPE:-epic}"
REBOOT_FLTOKEN="${FORTNITE_FLTOKEN:-3db3ba5dcbd2e16703f3978d}"
REBOOT_CALDERA="${FORTNITE_CALDERA:-eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJhY2NvdW50X2lkIjoiYmU5ZGE1YzJmYmVhNDQwN2IyZjQwZWJhYWQ4NTlhZDQiLCJnZW5lcmF0ZWQiOjE2Mzg3MTcyNzgsImNhbGRlcmFHdWlkIjoiMzgxMGI4NjMtMmE2NS00NDU3LTliNTgtNGRhYjNiNDgyYTg2IiwiYWNQcm92aWRlciI6IkVhc3lBbnRpQ2hlYXQiLCJub3RlcyI6IiIsImZhbGxiYWNrIjpmYWxzZX0.VAWQB67RTxhiWOxx7DBjnzDnXyyEnX7OljJm-j2d88G_WgwQ9wrE6lwMEHZHjBd1ISJdUO1UVUqkfLdU5nofBQ}"

sanitize_username() {
  local input="$1"
  local cleaned
  cleaned="$(echo -n "$input" | tr -cd '[:alnum:]')"
  if [[ -z "$cleaned" ]]; then
    cleaned="Player"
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

if [[ -n "${WINEPREFIX:-}" ]]; then
  matched_wine="$(pick_wine_bin_for_prefix "$WINEPREFIX")"
  if [[ -n "$matched_wine" && "${WINE_BIN:-}" != "$matched_wine" ]]; then
    echo "Using Wine binary matched to bottle: $matched_wine"
    WINE_BIN="$matched_wine"
  fi
fi

echo "Launching Fortnite with: $WINE_BIN"
echo "EXE: $FORTNITE_EXE"
EXE_DIR="$(cd "$(dirname "$FORTNITE_EXE")" && pwd)"
EXE_NAME="$(basename "$FORTNITE_EXE")"
cd "$EXE_DIR"

AUTH_LOGIN="${FORTNITE_AUTH_LOGIN:-Player}"
AUTH_PASSWORD="${FORTNITE_AUTH_PASSWORD:-}"
if [[ -z "$AUTH_PASSWORD" ]]; then
  AUTH_LOGIN="$(sanitize_username "$AUTH_LOGIN")@projectreboot.dev"
  AUTH_PASSWORD="Rebooted"
fi

# Match Reboot Launcher argument model for chapter 1 builds.
launch_args=(
  -epicapp=Fortnite
  -epicenv=Prod
  -epiclocale=en-us
  -epicportal
  -skippatchcheck
  -nobe
  -fromfl=eac
  "-fltoken=${REBOOT_FLTOKEN}"
  "-caldera=${REBOOT_CALDERA}"
  "-AUTH_LOGIN=${AUTH_LOGIN}"
  "-AUTH_PASSWORD=${AUTH_PASSWORD}"
  "-AUTH_TYPE=${AUTH_TYPE}"
)

if [[ "${#EXTRA_ARGS[@]}" -gt 0 ]]; then
  launch_args+=("${EXTRA_ARGS[@]}")
fi

"$WINE_BIN" "$EXE_NAME" "${launch_args[@]}"
