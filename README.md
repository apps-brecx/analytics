# Syruvia Analytics

Syruvia's own store analytics: sales and profit (with COGS from Inventory Hub),
our own "House" attribution, customer journeys, funnel drop-off, products,
customers and LTV, creative, email/SMS, and AI insights.

- Next.js 14 (App Router) + Prisma + PostgreSQL. Store day boundaries use America/New_York.
- Pages read only our database. Syncs run as jobs: `npm run job -- <name>` (see `src/lib/jobs/index.ts`).
- Pixel: `public/p.js` (storefront) and `public/checkout-pixel.js` (Shopify custom pixel) post to `/api/collect`.
- Thank-you page survey: `shopify-app/` (Shopify checkout UI extension) posts to `/api/survey`.
- Connections: `/connections` signs in to Shopify, Meta, Google Ads and TikTok (OAuth) and takes the Klaviyo, Claude and Inventory Hub keys. Stored encrypted in the `Connection` table (`CONNECTIONS_SECRET`); env vars are only a fallback. The first browser to save a connection becomes the owner; other browsers join with the owner code (`src/lib/connect/`).
- Deploy: `render.yaml` (web service for analytics.syruvia.com and t.syruvia.com, four crons, Postgres).

## Local

    cp .env.example .env   # set DATABASE_URL
    npm install
    npx prisma migrate deploy
    npm run seed:demo      # optional demo data (refuses if real orders exist)
    npm run dev
