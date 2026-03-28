#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARTIFACT_DIR="${REBOOT_ARTIFACT_DIR:-$HOME/Downloads/reboot-launcher/artifacts}"
INJECTOR_ZIP_URL="https://github.com/nefarius/Injector/releases/download/v1.5.0/Injector_x86_amd64_arm64.zip"
REBOOT_REPO="${REBOOT_REPO:-Milxnor/Project-Reboot-3.0}"
REBOOT_RUN_ID="${REBOOT_RUN_ID:-}"
REBOOT_WORKFLOW_FILE="${REBOOT_WORKFLOW_FILE:-msbuild.yml}"
REBOOT_WORKFLOW_REF="${REBOOT_WORKFLOW_REF:-master}"
if [[ -n "$REBOOT_RUN_ID" ]]; then
  REBOOT_ZIP_URL="https://nightly.link/${REBOOT_REPO}/actions/runs/${REBOOT_RUN_ID}/Reboot.zip"
else
  REBOOT_ZIP_URL="https://nightly.link/${REBOOT_REPO}/workflows/${REBOOT_WORKFLOW_FILE%.*}/${REBOOT_WORKFLOW_REF}/Reboot.zip"
fi
INJECTOR_ZIP="$ARTIFACT_DIR/Injector_x86_amd64_arm64.zip"
REBOOT_ZIP="$ARTIFACT_DIR/Reboot.zip"
INJECTOR_EXE="$ARTIFACT_DIR/injector_bin/x64/Injector.exe"
REBOOT_DLL="$ARTIFACT_DIR/reboot_dll/Project Reboot 3.0.dll"
REBOOT_DLL_SOURCE_TAG="$ARTIFACT_DIR/reboot_dll/.source_tag"
REBOOT_FORCE_DOWNLOAD="${REBOOT_FORCE_DOWNLOAD:-0}"
WHISKY_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Whisky/Libraries/Wine/bin/wine64"
WHISKY_BOTTLES_DIR="$HOME/Library/Containers/com.isaacmarovitz.Whisky/Bottles"
VECTOR_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Vector/Libraries/Wine/bin/wine64"
VECTOR_BOTTLES_DIR="$HOME/Library/Containers/com.isaacmarovitz.Vector/Bottles"
REQUESTED_PID="${1:-${WIN_PID:-}}"
INJECT_BY_NAME_ONLY="${INJECT_BY_NAME_ONLY:-1}"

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

mkdir -p "$ARTIFACT_DIR"

resolve_latest_reboot_run_zip_url() {
  local repo="$1"
  local workflow_file="$2"
  local preferred_branch="$3"
  local api_url="https://api.github.com/repos/${repo}/actions/workflows/${workflow_file}/runs?status=completed&per_page=25"
  local tmp_file
  tmp_file="$(mktemp)"
  curl -fsSL "$api_url" -o "$tmp_file" || {
    rm -f "$tmp_file"
    return 1
  }

  local run_id
  run_id="$(python3 - <<'PY' "$tmp_file" "$preferred_branch"
import json, sys
path, preferred = sys.argv[1], sys.argv[2]
data = json.load(open(path))
runs = data.get("workflow_runs", [])
preferred_runs = [r for r in runs if r.get("conclusion") == "success" and r.get("head_branch") == preferred]
fallback_runs = [r for r in runs if r.get("conclusion") == "success"]
chosen = preferred_runs[0] if preferred_runs else (fallback_runs[0] if fallback_runs else None)
print(chosen.get("id") if chosen else "")
PY
)"
  rm -f "$tmp_file"
  [[ -n "$run_id" ]] || return 1
  echo "https://nightly.link/${repo}/actions/runs/${run_id}/Reboot.zip"
}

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
  echo "wine64 not found."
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
      break
    elif [[ "${#bottles[@]}" -gt 1 ]]; then
      auto_bottle="$(pick_bottle_with_latest_fortnite_log "$BOTTLES_DIR")"
      if [[ -n "$auto_bottle" ]]; then
        export WINEPREFIX="$auto_bottle"
        break
      fi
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

if [[ ! -f "$INJECTOR_EXE" ]]; then
  echo "Downloading injector..."
  curl -fsSL -o "$INJECTOR_ZIP" "$INJECTOR_ZIP_URL"
  unzip -o "$INJECTOR_ZIP" -d "$ARTIFACT_DIR/injector_bin" >/dev/null
fi

current_tag=""
if [[ -f "$REBOOT_DLL_SOURCE_TAG" ]]; then
  current_tag="$(cat "$REBOOT_DLL_SOURCE_TAG" 2>/dev/null || true)"
fi
if [[ "$REBOOT_FORCE_DOWNLOAD" == "1" || ! -f "$REBOOT_DLL" || "$current_tag" != "$REBOOT_ZIP_URL" ]]; then
  echo "Downloading Project Reboot game-server DLL..."
  if ! curl -fsSL -o "$REBOOT_ZIP" "$REBOOT_ZIP_URL"; then
    if [[ -z "$REBOOT_RUN_ID" ]]; then
      fallback_zip_url="$(resolve_latest_reboot_run_zip_url "$REBOOT_REPO" "$REBOOT_WORKFLOW_FILE" "$REBOOT_WORKFLOW_REF" || true)"
      if [[ -n "$fallback_zip_url" ]]; then
        echo "Primary DLL URL failed. Falling back to latest successful run artifact..."
        REBOOT_ZIP_URL="$fallback_zip_url"
        curl -fsSL -o "$REBOOT_ZIP" "$REBOOT_ZIP_URL"
      else
        echo "Could not resolve a successful workflow run for ${REBOOT_REPO}/${REBOOT_WORKFLOW_FILE}."
        exit 1
      fi
    else
      echo "Configured REBOOT_RUN_ID artifact was not downloadable: $REBOOT_RUN_ID"
      exit 1
    fi
  fi
  unzip -o "$REBOOT_ZIP" -d "$ARTIFACT_DIR/reboot_dll" >/dev/null
  printf '%s' "$REBOOT_ZIP_URL" > "$REBOOT_DLL_SOURCE_TAG"
fi

TARGET_DLL_PATH="${INJECT_DLL_PATH:-$REBOOT_DLL}"
if [[ ! -f "$TARGET_DLL_PATH" ]]; then
  echo "DLL file not found: $TARGET_DLL_PATH"
  exit 1
fi

DLL_WIN_PATH="Z:${TARGET_DLL_PATH//\//\\}"

if [[ -n "$REQUESTED_PID" ]]; then
  echo "Injecting DLL into Fortnite process PID $REQUESTED_PID..."
  "$WINE_BIN" "$INJECTOR_EXE" --process-id "$REQUESTED_PID" --inject "$DLL_WIN_PATH"
elif [[ "$INJECT_BY_NAME_ONLY" == "1" ]]; then
  echo "Injecting DLL into Fortnite process by image name..."
  "$WINE_BIN" "$INJECTOR_EXE" --process-name "FortniteClient-Win64-Shipping.exe" --inject "$DLL_WIN_PATH"
else
  TASKLIST_OUTPUT="$("$WINE_BIN" cmd /c tasklist /FI "IMAGENAME eq FortniteClient-Win64-Shipping.exe" /FO CSV /NH 2>/dev/null | tr -d '\r' || true)"
  WIN_PID="$(awk -F',' '
    tolower($1) ~ /^"?fortniteclient-win64-shipping\.exe"?$/ {
      pid=$2
      gsub(/"/, "", pid)
      gsub(/ /, "", pid)
      print pid
    }
  ' <<< "$TASKLIST_OUTPUT" | tail -n1)"
  if [[ -n "$WIN_PID" ]]; then
    echo "Injecting DLL into Fortnite process PID $WIN_PID..."
    "$WINE_BIN" "$INJECTOR_EXE" --process-id "$WIN_PID" --inject "$DLL_WIN_PATH"
  else
    echo "Could not resolve a Windows PID via tasklist. Falling back to process-name injection..."
    "$WINE_BIN" "$INJECTOR_EXE" --process-name "FortniteClient-Win64-Shipping.exe" --inject "$DLL_WIN_PATH"
  fi
fi
echo "Injection complete."
