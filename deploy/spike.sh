#!/usr/bin/env bash
# Runs the Phase 2 go/no-go: asks the enclave to reach X and Anthropic, then checks the signed
# result against the enclave's public key. Costs one X Post read, one search page and one
# small Messages call.
set -euo pipefail
URL="${1:?usage: deploy/spike.sh <enclave url> <public X post id>}"
POST_ID="${2:?usage: deploy/spike.sh <enclave url> <public X post id>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUTDIR="$ROOT/deploy/spike"
mkdir -p "$OUTDIR"

echo "health_check:"
curl -sf "$URL/health_check" | tee "$OUTDIR/health-$STAMP.json" | jq .
PK="$(jq -r .pk "$OUTDIR/health-$STAMP.json")"

# /spike needs the same HMAC as /snapshot: export ENCLAVE_HMAC_KEY (the value in the AWS secret) first.
: "${ENCLAVE_HMAC_KEY:?export ENCLAVE_HMAC_KEY (the value in the AWS secret) first}"
BODY="{\"post_id\": \"$POST_ID\"}"
SIG="$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$ENCLAVE_HMAC_KEY" | sed 's/^.*= //')"
curl -sf -H 'Content-Type: application/json' -H "x-chek-auth: $SIG" -d "$BODY" "$URL/spike" > "$OUTDIR/spike-$STAMP.json"
jq . "$OUTDIR/spike-$STAMP.json"
pnpm --dir "$ROOT" --filter @chek/core verify-spike "$OUTDIR/spike-$STAMP.json" "$PK"
