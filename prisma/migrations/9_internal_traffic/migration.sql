-- Team (internal) traffic: why a visit or browser is the team's own. Such visits are also marked
-- isBot, so every count that leaves bots out leaves them out too. New nullable columns only.
ALTER TABLE "WebSession" ADD COLUMN IF NOT EXISTS "internal" TEXT;
ALTER TABLE "Visitor" ADD COLUMN IF NOT EXISTS "internal" TEXT;
