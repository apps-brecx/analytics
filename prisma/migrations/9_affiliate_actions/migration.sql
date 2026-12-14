-- Affiliate conversions from Impact (partner, commission, order). New table only; nothing else is touched.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "AffiliateAction" (
  "id" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "orderRef" TEXT,
  "orderId" TEXT,
  "partnerId" TEXT,
  "partnerName" TEXT,
  "campaignId" TEXT,
  "state" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "payout" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "eventDate" TIMESTAMP(3) NOT NULL,
  "lockingDate" TIMESTAMP(3),
  "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AffiliateAction_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AffiliateAction_orderId_idx" ON "AffiliateAction"("orderId");
CREATE INDEX IF NOT EXISTS "AffiliateAction_eventDate_idx" ON "AffiliateAction"("eventDate");
