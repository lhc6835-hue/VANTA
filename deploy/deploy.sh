#!/usr/bin/env bash
# 사용법: CF_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... ./deploy/deploy.sh
# 화면 파일은 Worker 스크립트에, 음원(dist/sfx)은 Workers KV 에 올린다.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=${WORKER_NAME:-vanta}
BASE=https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID
AUTH=()
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] && AUTH=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
npm run build
node deploy/build-worker.mjs

# KV 네임스페이스 (없으면 생성)
NS=$(curl -sf "${AUTH[@]}" "$BASE/storage/kv/namespaces?per_page=100" | python3 -c "import sys,json;print(next((n['id'] for n in json.load(sys.stdin)['result'] if n['title']=='$NAME-sfx'),''))")
if [ -z "$NS" ]; then
  NS=$(curl -sf -X POST "${AUTH[@]}" -H 'content-type: application/json' "$BASE/storage/kv/namespaces" -d "{\"title\":\"$NAME-sfx\"}" | python3 -c "import sys,json;print(json.load(sys.stdin)['result']['id'])")
fi
echo "KV $NS"
for f in dist/sfx/*; do
  curl -sf -X PUT "${AUTH[@]}" "$BASE/storage/kv/namespaces/$NS/values/$(basename "$f")" --data-binary "@$f" -H 'content-type: application/octet-stream' > /dev/null && echo "  up $(basename "$f")"
done

curl -sf -X PUT "$BASE/workers/scripts/$NAME" "${AUTH[@]}" \
  -F "metadata={\"main_module\":\"worker.js\",\"compatibility_date\":\"2026-11-01\",\"bindings\":[{\"type\":\"kv_namespace\",\"name\":\"SFX\",\"namespace_id\":\"$NS\"}]};type=application/json" \
  -F 'worker.js=@deploy/worker.js;type=application/javascript+module' | python3 -c "import sys,json;d=json.load(sys.stdin);print('upload', d['success'])"
curl -sf -X POST "$BASE/workers/scripts/$NAME/subdomain" "${AUTH[@]}" -H 'content-type: application/json' -d '{"enabled":true,"previews_enabled":false}' | python3 -c "import sys,json;print('subdomain', json.load(sys.stdin)['success'])"
