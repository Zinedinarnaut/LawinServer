#!/usr/bin/env bash
set -euo pipefail

LAWIN_BLOCK=$(cat <<'BLOCK'

# BEGIN LAWIN REDIRECT
127.0.0.1 account-public-service-prod03.ol.epicgames.com
127.0.0.1 fortnite-public-service-prod11.ol.epicgames.com
127.0.0.1 prod.ol.epicgames.com
127.0.0.1 xmpp-service-prod.ol.epicgames.com
127.0.0.1 social-chat-public-service-prod06.ol.epicgames.com
127.0.0.1 party-service-prod.ol.epicgames.com
127.0.0.1 presence-public-service-prod.ol.epicgames.com
127.0.0.1 lightswitch-public-service-prod06.ol.epicgames.com
127.0.0.1 launcher-public-service-prod06.ol.epicgames.com
127.0.0.1 friends-public-service-prod06.ol.epicgames.com
127.0.0.1 eulatracking-public-service-prod06.ol.epicgames.com
127.0.0.1 datarouter.ol.epicgames.com
127.0.0.1 fngw-mcp-gc-livefn.ol.epicgames.com
# END LAWIN REDIRECT
BLOCK
)

strip_lawin_block() {
  local input_file="$1"
  awk '
    /# BEGIN LAWIN REDIRECT/ { skip=1; next }
    /# END LAWIN REDIRECT/ { skip=0; next }
    skip == 0 { print }
  ' "$input_file"
}

apply_block_to_hosts_file() {
  local target_file="$1"
  local tmp_file
  tmp_file="$(mktemp)"

  if [[ ! -f "$target_file" ]]; then
    mkdir -p "$(dirname "$target_file")"
    printf '# 127.0.0.1 localhost\n' > "$target_file"
  fi

  strip_lawin_block "$target_file" > "$tmp_file"
  printf '%s\n' "$LAWIN_BLOCK" >> "$tmp_file"
  cp "$tmp_file" "$target_file"
  rm -f "$tmp_file"
}

apply_system_hosts_if_possible() {
  if [[ ! -f /etc/hosts ]]; then
    echo "/etc/hosts not found; skipping system hosts update."
    return
  fi

  if command -v sudo >/dev/null 2>&1; then
    local tmp_file backup_file
    tmp_file="$(mktemp)"
    backup_file="/etc/hosts.lawin.backup.$(date +%Y%m%d%H%M%S)"
    strip_lawin_block /etc/hosts > "$tmp_file"
    printf '%s\n' "$LAWIN_BLOCK" >> "$tmp_file"

    echo "Backing up /etc/hosts to $backup_file"
    if sudo cp /etc/hosts "$backup_file" && sudo cp "$tmp_file" /etc/hosts; then
      sudo dscacheutil -flushcache || true
      sudo killall -HUP mDNSResponder || true
      echo "Applied Lawin host redirects to /etc/hosts"
    else
      echo "Could not update /etc/hosts automatically."
      echo "Run this script directly in your Terminal and enter your password when prompted."
    fi
    rm -f "$tmp_file"
  else
    echo "sudo not found, skipping /etc/hosts update."
  fi
}

apply_bottle_hosts() {
  local updated=0
  local bottles_root bottle hosts_file

  for bottles_root in \
    "$HOME/Library/Containers/com.isaacmarovitz.Whisky/Bottles" \
    "$HOME/Library/Containers/com.isaacmarovitz.Vector/Bottles"; do
    [[ -d "$bottles_root" ]] || continue

    while IFS= read -r bottle; do
      hosts_file="$bottle/drive_c/windows/system32/drivers/etc/hosts"
      apply_block_to_hosts_file "$hosts_file"
      echo "Applied Lawin redirects to bottle hosts: $hosts_file"
      updated=1
    done < <(find "$bottles_root" -mindepth 1 -maxdepth 1 -type d | sort)
  done

  if [[ "$updated" -eq 0 ]]; then
    echo "No Whisky/Vector bottles found to update."
  fi
}

apply_system_hosts_if_possible
apply_bottle_hosts
