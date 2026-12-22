# Syruvia Analytics

Syruvia's own store analytics: sales and profit (with COGS from Inventory Hub),
our own "House" attribution, customer journeys, funnel drop-off, products,
customers and LTV, creative, email/SMS, and AI insights.

- Next.js 14 (App Router) + Prisma + PostgreSQL. Store day boundaries use America/New_York.
- Pages read only our database. Syncs run as jobs: `npm run job -- <name>` (see `src/lib/jobs/index.ts`).
- Pixel: `public/p.js` (storefront) and `public/checkout-pixel.js` (Shopify custom pixel) post to `/api/collect`.
- Website health (`/site`): visual funnel and page flow, session recordings with replay, a visitor list, heat maps, rage clicks, dead clicks, script errors and speed. `p.js` sends every click with its position; `/rec.js` serves the recorder (rrweb plus `public/rec-core.js`) which uploads compressed chunks to `/api/rec` (`Replay`, `ReplayChunk`). Typed text is masked in the browser before upload. A search box keeps the words that were searched, with any email or long number in that query starred. Emails and long numbers elsewhere on the page are starred too. Account and checkout pages are never recorded (`public/p.js` does not load the recorder there, `public/rec-core.js` refuses to start, and `/api/rec` drops a chunk whose path is one of those pages). Search, cart and checkout events are still tracked. Recording can be paused and its retention changed on the Recordings page; storage is capped and pruned automatically (`src/lib/site/replay.ts`). Replays and page copies are only served to the owner's browser, or to the bot API below.
- Thank-you page survey: `shopify-app/` (Shopify checkout UI extension) posts to `/api/survey`.
- Connections: `/connections` signs in to Shopify, Meta, Google Ads and TikTok (OAuth) and takes the Klaviyo, Claude and Inventory Hub keys. Stored encrypted in the `Connection` table (`CONNECTIONS_SECRET`); env vars are only a fallback. Who can change things: see People below (`src/lib/users.ts`).
- Ask AI (`src/lib/chat`, `src/components/chat`, `/api/chat`): a chat panel on every page. Each question is sent to Claude with the page's path, filters, on-screen text and any highlighted text. Claude can call the dashboard's own metric functions (so its numbers match the pages) and run read-only SQL: one SELECT, in a READ ONLY transaction, 15 seconds and 200 rows at most, with the `Connection`, `Setting` and `ReplayChunk` tables and the hashed contact columns out of reach. Only the owner's browser can ask, and `AI_CHAT_DAILY_LIMIT` (default 200) caps questions per day. The Claude API key is pasted once in the panel (or on `/connections`); `AI_CHAT_MODEL` picks the model.
- Deploy: `render.yaml` (web service for analytics.syruvia.com and t.syruvia.com, four crons, Postgres).
- Shipping: `src/lib/integrations/veeqo.ts` reads the price of every label from Veeqo's own API (`allocations[].shipment.outbound_label_charges`, key pasted once on `/connections`) into `ShippingLabel`, and sets `Order.shippingCost` (source `veeqo_api`) to the sum of an order's priced labels. Inventory Hub's figure for the same order is kept in `Order.hubShippingCost` and the Costs page shows the two side by side. First connect loads 24 months in resumable steps; after that the orders Veeqo changed are re-read every 5 minutes (`LIVE_VEEQO_MIN`). Veeqo's API has no price for labels bought outside its rates and no carrier adjustments.
- Live sync (`src/lib/live`, started by `src/instrumentation.ts` inside the web service): Shopify pushes orders, refunds, edits and deletes to `/api/webhooks/shopify` (signature checked with the app's client secret; subscriptions are created automatically), and each order is stored, costed and attributed as it lands. Sources with no push are polled on a timer: Inventory Hub costs, ad spend and changed products every 5 minutes, Klaviyo every 15, plus an order check every 2 minutes. The crons stay as the safety net and do the heavy work (history loads, full re-cost, refitting the attribution model). `LIVE_SYNC=off` turns it off; `LIVE_COSTS_MIN`, `LIVE_ADS_MIN`, `LIVE_KLAVIYO_MIN`, `LIVE_PRODUCTS_MIN`, `LIVE_ORDERS_MIN` change the timers.

## Local

    cp .env.example .env   # set DATABASE_URL
    npm install
    npx prisma migrate deploy
    npm run seed:demo      # optional demo data (refuses if real orders exist)
    npm run dev

## People and sign-in

- Settings > People lists who may sign in (name + email). Sign-in is "Continue with Google" (the Google Ads OAuth client, Internal consent screen, so syruvia.com accounts) or a 6-digit code emailed through a Gmail mailbox connected on that page. No passwords. Sessions last 400 days (cookie `sa_session`).
- "Require sign-in" is off by default (dashboard open, as before) and can only be turned on from a signed-in browser.
- **Brecx account** (`src/lib/brecx.ts`, off until set up): one login for every company app. Set `BRECX_AUTH_URL`, `BRECX_CLIENT_ID` and `BRECX_CLIENT_SECRET` on the web service (the secret comes from `internal:save` on the Brecx auth service, whose return address here is `https://analytics.syruvia.com/api/auth/brecx/callback`). The Brecx Team page then decides who gets in: Viewer sees everything and keeps their own home screen, lists and reports; Editor also changes what everyone sees, and may send reports out. Taking it away there closes the dashboard within about a minute. People are matched to this list by email the first time; after that the older sign-ins don't work for them. "Require sign-in" must be on for any of this to keep someone out.
- Emergency: set `SIGNIN_OFF=1` on the web service and the dashboard opens up again.

## Read-only bot API

`/api/bot/*` is for the Grok bot that reviews session recordings. It does not accept the dashboard cookie. Every route requires `Authorization: Bearer <ANALYTICS_BOT_TOKEN>`.

Set `ANALYTICS_BOT_TOKEN` on the Render **web** service (the `syruvia-analytics` service in `render.yaml`). The blueprint marks it `sync: false`, so paste a long random value in the Render dashboard and do not commit it. If the variable is unset, these routes return 503. A missing or wrong token returns 401. The dashboard's own routes are unchanged.

Dates are store days (`America/New_York`), `YYYY-MM-DD`, inclusive.

- `GET /api/bot/sessions?from=&to=&flag=&hasReplay=&converted=&limit=&offset=` — session metadata, funnel step, revenue, rage / dead-click / error counts, and the friction flags from `src/lib/site/flags.ts`. `flag` is one of `checkout_error`, `left_checkout`, `broke_after_click`, `past_customer`, `rage`, `left_cart`, `search_nothing`, `long_no_cart`.
- `GET /api/bot/sessions/:id/digest` — the recording's play-by-play text and the visit dossier (`recordingDigest` and `visitDossier` in `src/lib/site/analysis.ts`).
- `GET /api/bot/sessions/:id/replay` — the raw rrweb JSON for that session.
- `GET /api/bot/analyses?from=&to=&limit=&offset=&kind=` — saved `SessionAnalysis` and `VisitGroupAnalysis` rows. `kind` is `all` (default), `session`, or `group`.
- Each person's last date range is remembered per browser (cookie `sa_d_<id>`) and on the server (`Setting user:<id>:dates`) for new browsers.
