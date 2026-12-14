# Syruvia Analytics

Syruvia's own store analytics: sales and profit (with COGS from Inventory Hub),
our own "House" attribution, customer journeys, funnel drop-off, products,
customers and LTV, creative, email/SMS, and AI insights.

- Next.js 14 (App Router) + Prisma + PostgreSQL. Store day boundaries use America/New_York.
- Pages read only our database. Syncs run as jobs: `npm run job -- <name>` (see `src/lib/jobs/index.ts`).
- Pixel: `public/p.js` (storefront) and `public/checkout-pixel.js` (Shopify custom pixel) post to `/api/collect`.
- Website health (`/site`): visual funnel and page flow, session recordings with replay, a visitor list, heat maps, rage clicks, dead clicks, script errors and speed. `p.js` sends every click with its position; `/rec.js` serves the recorder (rrweb plus `public/rec-core.js`) which uploads compressed chunks to `/api/rec` (`Replay`, `ReplayChunk`). Typed text, emails and long numbers are masked in the browser; account and checkout pages are never recorded. Recording can be paused and its retention changed on the Recordings page; storage is capped and pruned automatically (`src/lib/site/replay.ts`). Replays and page copies are only served to the owner's browser.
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
- Emergency: set `SIGNIN_OFF=1` on the web service and the dashboard opens up again.
- Each person's last date range is remembered per browser (cookie `sa_d_<id>`) and on the server (`Setting user:<id>:dates`) for new browsers.
