-- Visits are counted only with proof of a person (lib/bot-score.ts HUMAN_PROOF): the pixel's "moved"
-- (first real mouse move, touch, wheel or key), a cart, checkout, purchase or email. null = a visit
-- from before the pixel could tell (2026-12-18 ~16:50 UTC), judged by its bot score as before.
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "human" BOOLEAN;

-- Once, for visits since the pixel could tell: set it from what they sent, and leave out the ones
-- with no sign of a person (the team's own visits keep their reason; nothing else changes).
UPDATE "WebSession" s SET human = EXISTS (
    SELECT 1 FROM "Event" e WHERE e."sessionId" = s.id AND e.ts >= '2026-12-18 12:00'
       AND e.type IN ('moved', 'add_to_cart', 'checkout_started', 'checkout_completed', 'identify'))
 WHERE s."startedAt" >= '2026-12-18 12:00' AND s.human IS NULL AND EXISTS (
    SELECT 1 FROM "Event" e WHERE e."sessionId" = s.id AND e.ts >= '2026-12-18 12:00' AND e.type = 'session_start' AND e.props ? 'wd');

UPDATE "WebSession" SET "isBot" = true WHERE human = false AND NOT "isBot";
UPDATE "WebSession" SET "isBot" = false WHERE human = true AND "isBot" AND internal IS NULL AND COALESCE("botScore", 0) < 70;
