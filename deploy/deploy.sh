#!/usr/bin/env bash
# 사용법: CF_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... ./deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=${WORKER_NAME:-vanta}
npm run build
node deploy/build-worker.mjs
AUTH=()
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] && AUTH=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
API=https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/$NAME
curl -sf -X PUT "$API" "${AUTH[@]}" \
  -F 'metadata={"main_module":"worker.js","compatibility_date":"2026-11-01"};type=application/json' \
  -F 'worker.js=@deploy/worker.js;type=application/javascript+module' | python3 -c "import sys,json;d=json.load(sys.stdin);print('upload', d['success'])"
curl -sf -X POST "$API/subdomain" "${AUTH[@]}" -H 'content-type: application/json' -d '{"enabled":true,"previews_enabled":false}' | python3 -c "import sys,json;print('subdomain', json.load(sys.stdin)['success'])"
