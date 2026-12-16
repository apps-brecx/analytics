-- Shopify's abandoned checkouts (a shopper who reached checkout and gave contact details), kept so a visit can
-- link to its checkout in Shopify admin and show the codes Shopify saw. New table only: no lock on anything else.
CREATE TABLE IF NOT EXISTS "ShopifyCheckout" (
  "id" TEXT NOT NULL,
  "token" TEXT,
  "sessionId" TEXT,
  "visitorId" TEXT,
  "customerId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  "discountCodes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "total" DECIMAL(12,2),
  "items" INTEGER,
  CONSTRAINT "ShopifyCheckout_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ShopifyCheckout_sessionId_idx" ON "ShopifyCheckout"("sessionId");
CREATE INDEX IF NOT EXISTS "ShopifyCheckout_token_idx" ON "ShopifyCheckout"("token");
CREATE INDEX IF NOT EXISTS "ShopifyCheckout_customerId_idx" ON "ShopifyCheckout"("customerId");
CREATE INDEX IF NOT EXISTS "ShopifyCheckout_createdAt_idx" ON "ShopifyCheckout"("createdAt");
