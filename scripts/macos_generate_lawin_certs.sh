#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CERT_DIR="${PROJECT_ROOT}/certs"

mkdir -p "$CERT_DIR"

CA_KEY="$CERT_DIR/lawin-ca.key"
CA_CERT="$CERT_DIR/lawin-ca.crt"
SERVER_KEY="$CERT_DIR/lawin-server.key"
SERVER_CSR="$CERT_DIR/lawin-server.csr"
SERVER_CERT="$CERT_DIR/lawin-server.crt"
SERVER_EXT="$CERT_DIR/lawin-server.ext"

if [[ ! -f "$CA_KEY" || ! -f "$CA_CERT" ]]; then
  openssl genrsa -out "$CA_KEY" 4096 >/dev/null 2>&1
  openssl req -x509 -new -nodes -key "$CA_KEY" -sha256 -days 3650 \
    -subj "/CN=Lawin Local CA" \
    -out "$CA_CERT" >/dev/null 2>&1
fi

openssl genrsa -out "$SERVER_KEY" 2048 >/dev/null 2>&1
openssl req -new -key "$SERVER_KEY" \
  -subj "/CN=account-public-service-prod03.ol.epicgames.com" \
  -out "$SERVER_CSR" >/dev/null 2>&1

cat > "$SERVER_EXT" <<'EXT'
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
DNS.1 = account-public-service-prod03.ol.epicgames.com
DNS.2 = fortnite-public-service-prod11.ol.epicgames.com
DNS.3 = prod.ol.epicgames.com
DNS.4 = lightswitch-public-service-prod06.ol.epicgames.com
DNS.5 = launcher-public-service-prod06.ol.epicgames.com
DNS.6 = *.ol.epicgames.com
DNS.7 = localhost
IP.1 = 127.0.0.1
EXT

openssl x509 -req -in "$SERVER_CSR" -CA "$CA_CERT" -CAkey "$CA_KEY" -CAcreateserial \
  -out "$SERVER_CERT" -days 825 -sha256 -extfile "$SERVER_EXT" >/dev/null 2>&1

echo "Generated certificates in: $CERT_DIR"
echo "CA cert: $CA_CERT"
echo "Server cert: $SERVER_CERT"
