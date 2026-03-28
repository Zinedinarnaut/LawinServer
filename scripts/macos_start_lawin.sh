#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

cd "${PROJECT_ROOT}"

if [[ ! -d node_modules ]]; then
  echo "node_modules not found, installing dependencies..."
  npm install
fi

echo "Starting LawinServer (HTTP:3551, XMPP/Matchmaker:80)..."
npm start
