-- Identity links (which browsers are one shopper) and the Klaviyo profile map.
-- New nullable columns with no default are catalogue changes only, but each still needs a brief
-- exclusive lock on its table: give up after 5 seconds instead of queueing behind a long query.
SET lock_timeout = '5s';

CREATE TABLE "IdentityKey" (
  "kind" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "personId" TEXT,
  "visitorId" TEXT,
  "firstSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IdentityKey_pkey" PRIMARY KEY ("kind", "value")
);
CREATE INDEX "IdentityKey_personId_idx" ON "IdentityKey"("personId");

CREATE TABLE "KlaviyoProfile" (
  "id" TEXT NOT NULL,
  "emailHash" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "KlaviyoProfile_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "KlaviyoProfile_emailHash_idx" ON "KlaviyoProfile"("emailHash");

ALTER TABLE "WebSession" ADD COLUMN "marketing" BOOLEAN, ADD COLUMN "klaviyoAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN "visitorVia" TEXT;
