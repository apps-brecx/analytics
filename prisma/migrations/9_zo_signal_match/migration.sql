-- Recognizing a returning shopper whose browser lost our ID, by network address and device (lib/signal-match.ts).
-- New nullable columns and a new table only. Addresses are kept as keyed hashes, never as written.
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "deviceKey" TEXT;
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "saidEmail" TEXT;
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "matchOf" TEXT;
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "matchState" TEXT;
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "matchWhy" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "matchedAt" TIMESTAMP(3);
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "matchTest" TEXT;
CREATE INDEX IF NOT EXISTS "Visitor_matchOf_idx" ON "Visitor"("matchOf");
CREATE INDEX IF NOT EXISTS "Visitor_matchState_idx" ON "Visitor"("matchState");
CREATE TABLE IF NOT EXISTS "VisitorNet" (
  "netKey" TEXT NOT NULL,
  "visitorId" TEXT NOT NULL,
  "firstSeen" TIMESTAMP(3) NOT NULL,
  "lastSeen" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VisitorNet_pkey" PRIMARY KEY ("netKey", "visitorId")
);
CREATE INDEX IF NOT EXISTS "VisitorNet_lastSeen_idx" ON "VisitorNet"("lastSeen");
-- Every link made before today came from an email, sign-in or email click, so those browsers are certain.
UPDATE "Visitor" v SET "saidEmail" = p."emailHash" FROM "Person" p WHERE p.id = v."personId" AND p."emailHash" IS NOT NULL AND v."saidEmail" IS NULL;
