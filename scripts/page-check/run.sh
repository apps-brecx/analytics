#!/usr/bin/env bash
# The whole page check on a local test database (DATABASE_URL): demo data, awkward data, build, start, open every page.
set -euo pipefail
case "${DATABASE_URL:-}" in *render.com*|*onrender*|*amazonaws*|"") echo "Set DATABASE_URL to a local test database."; exit 1;; esac
npx tsx scripts/seed-demo.ts
npx tsx scripts/page-check/hostile.ts
# Custom reports must show the same numbers as the pages, on demo data plus the awkward data (credit worked out first).
npx tsx scripts/run.ts attribution > /dev/null
npx tsx scripts/reports-check.ts
# The Profit and Discounts pages must show the same numbers as Home.
npx tsx scripts/money-check.ts
# Shoppers who cleared their cookies: who is recognized, who is left alone.
npx tsx scripts/match-check.ts
# Every counted visit brings its source to attribution, whenever its first sign of a person comes.
npx tsx scripts/source-check.ts
# AI apps connected to the data: let in, same numbers as the pages, stopped when they should be.
npx tsx scripts/mcp-check.ts
npm run build
PORT=${PORT:-3999} LIVE_SYNC=off npx next start -p "${PORT:-3999}" > page-check-server.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for i in $(seq 1 60); do curl -sf "http://localhost:${PORT:-3999}/api/health" >/dev/null 2>&1 && break || sleep 1; done
npx tsx scripts/page-check/hostile.ts  # again, so Live now (last 30 minutes) has fresh awkward visits
# Two checks side by side: every address answers, and every page looks right in a real browser (see look.ts).
export BASE="http://localhost:${PORT:-3999}"
npx tsx scripts/page-check/look.ts > page-check-look.log 2>&1 &
LOOK=$!
CRAWLED=0; npx tsx scripts/page-check/crawl.ts || CRAWLED=1
LOOKED=0; wait $LOOK || LOOKED=1
cat page-check-look.log
exit $((CRAWLED + LOOKED))
