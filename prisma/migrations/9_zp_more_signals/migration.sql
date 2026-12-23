-- City and network of a visit (from the store's Cloudflare route), who clicked a Shopify email, and matches between
-- an app's own browser and the phone's browser. New nullable columns only.
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "city" TEXT;
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "network" TEXT;
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "emailClick" TEXT;
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "phoneKey" TEXT;
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "matchVia" TEXT;
