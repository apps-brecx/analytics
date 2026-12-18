-- Bot score per visit (lib/bot-score.ts): 1-99 chance the visit is a bot, the reasons, and when it was
-- last scored. Visits at 70+ also get isBot = true, so every count that leaves bots out leaves them out.
-- New nullable columns only.
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "botScore" INTEGER;
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "botWhy" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "botAt" TIMESTAMP(3);
