#!/usr/bin/env bash
set -euo pipefail

DEFAULT_EXE="$HOME/Downloads/Fortnite 3.1/Fortnite/FortniteGame/Binaries/Win64/FortniteClient-Win64-Shipping.exe"
FORTNITE_EXE="${1:-$DEFAULT_EXE}"
PATCH_MATCHMAKING="${PATCH_MATCHMAKING:-0}"

if [[ ! -f "$FORTNITE_EXE" ]]; then
  echo "Fortnite executable not found: $FORTNITE_EXE"
  echo "Pass the EXE path explicitly:"
  echo "  $0 \"/absolute/path/to/FortniteClient-Win64-Shipping.exe\""
  exit 1
fi

backup_path="${FORTNITE_EXE}.lawin.backup"
if [[ ! -f "$backup_path" ]]; then
  cp "$FORTNITE_EXE" "$backup_path"
  echo "Created backup: $backup_path"
fi

patch_utf16_string() {
  local file="$1"
  local label="$2"
  local original="$3"
  local patched="$4"

  local result
  result="$(perl -MEncode -e '
    use strict; use warnings;
    my ($f,$orig,$new) = @ARGV;
    open my $in, "<:raw", $f or die "open-read-failed";
    local $/; my $data = <$in>; close $in;

    my $o = encode("UTF-16LE", $orig);
    my $n = encode("UTF-16LE", $new);

    if (index($data, $n) >= 0) {
      print "already_patched";
      exit 0;
    }

    if (index($data, $o) < 0) {
      print "pattern_missing";
      exit 0;
    }

    $data =~ s/\Q$o\E/$n/s;

    open my $out, ">:raw", $f or die "open-write-failed";
    print {$out} $data;
    close $out;

    print "patched";
  ' "$file" "$original" "$patched")"

  case "$result" in
    patched)
      echo "[$label] Patched"
      ;;
    already_patched)
      echo "[$label] Already patched"
      ;;
    pattern_missing)
      echo "[$label] Pattern not found. This build may already be modified or unsupported."
      return 1
      ;;
    *)
      echo "[$label] Unexpected result: $result"
      return 1
      ;;
  esac
}

HEADLESS_ORIGINAL='-invitesession -invitefrom -party_joininfo_token -replay'
HEADLESS_PATCHED='-log -nosplash -nosound -nullrhi -useolditemcards       '

MATCHMAKING_ORIGINAL='?EncryptionToken='
# 16 chars + one trailing null character to match the launcher's 33-byte null patch.
MATCHMAKING_PATCHED=$(printf '                \0')

patch_utf16_string "$FORTNITE_EXE" "headless" "$HEADLESS_ORIGINAL" "$HEADLESS_PATCHED"

if [[ "$PATCH_MATCHMAKING" == "1" ]]; then
  patch_utf16_string "$FORTNITE_EXE" "matchmaking" "$MATCHMAKING_ORIGINAL" "$MATCHMAKING_PATCHED"
fi

echo "Done."
