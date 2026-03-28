#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CA_CERT="${PROJECT_ROOT}/certs/lawin-ca.crt"

if [[ ! -f "$CA_CERT" ]]; then
  echo "Missing CA cert at $CA_CERT"
  echo "Run ./scripts/macos_generate_lawin_certs.sh first."
  exit 1
fi

import_for_prefix() {
  local prefix="$1"
  local wine_bin="$2"

  [[ -d "$prefix" ]] || return 0
  [[ -x "$wine_bin" ]] || return 0

  echo "Importing CA into: $prefix"

  local win_cert_path
  win_cert_path=$(WINEPREFIX="$prefix" "$wine_bin" winepath -w "$CA_CERT" | tr -d '\r')

  WINEPREFIX="$prefix" "$wine_bin" cmd /c "certutil -addstore -f Root \"$win_cert_path\"" >/dev/null
}

WHISKY_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Whisky/Libraries/Wine/bin/wine64"
VECTOR_WINE="$HOME/Library/Application Support/com.isaacmarovitz.Vector/Libraries/Wine/bin/wine64"

for prefix in "$HOME/Library/Containers/com.isaacmarovitz.Whisky/Bottles"/*; do
  import_for_prefix "$prefix" "$WHISKY_WINE"
done

for prefix in "$HOME/Library/Containers/com.isaacmarovitz.Vector/Bottles"/*; do
  import_for_prefix "$prefix" "$VECTOR_WINE"
done

echo "CA import complete."
