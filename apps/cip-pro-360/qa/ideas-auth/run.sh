set -euo pipefail
repo="$PWD"
tmp="$(mktemp -d)"
cd "$tmp"
cli(){ npx --yes supabase@2.39.2 "$@"; }
cli init
mkdir -p supabase/migrations supabase/functions
cp -r "$repo/supabase/functions/cip-admin" supabase/functions/
cp "$repo/apps/cip-pro-360/qa/ideas-auth/base.sql" supabase/migrations/20200101000000_base.sql
cp "$repo/apps/cip-pro-360/schema/admin.sql" supabase/migrations/20200102000000_admin.sql
for part in 20261201201000 20261201214000 20261201220500 20261201221500 20261207130200; do cp "$repo"/supabase/migrations/"$part"_*.sql supabase/migrations/; done
cli start -x studio,imgproxy,storage-api,realtime,logflare,vector,postgres-meta,supavisor >start.log 2>&1 || { grep -Ei 'ERROR|failed|FATAL' start.log | tail -8; exit 1; }
cli status -o env >local.env
set -a; source local.env; set +a
cli functions serve cip-admin >serve.log 2>&1 &
for i in $(seq 1 120); do if curl -s -o /dev/null -w '%{http_code}' -X OPTIONS -H "Authorization: Bearer $ANON_KEY" "$API_URL/functions/v1/cip-admin" | grep -q '^204$'; then break; fi; sleep 1; done
npm install --prefix "$tmp/ui" --no-audit --no-fund playwright-core@1.56.1 >/dev/null
export CIP_QA_PLAYWRIGHT="$tmp/ui/node_modules/playwright-core/index.mjs"
export CIP_QA_CHROME="$(command -v google-chrome)"
node "$repo/apps/cip-pro-360/qa/ideas-auth/check.mjs"
