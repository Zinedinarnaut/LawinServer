#!/usr/bin/env bash
set -euo pipefail

TMP_FILE="$(mktemp)"

awk '
  /# BEGIN LAWIN REDIRECT/ { skip=1; next }
  /# END LAWIN REDIRECT/ { skip=0; next }
  skip == 0 { print }
' /etc/hosts > "$TMP_FILE"

sudo cp "$TMP_FILE" /etc/hosts
rm -f "$TMP_FILE"

sudo dscacheutil -flushcache || true
sudo killall -HUP mDNSResponder || true

echo "Removed Lawin host redirects from /etc/hosts"
