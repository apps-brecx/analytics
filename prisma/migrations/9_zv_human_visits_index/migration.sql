-- 97% of saved visits are bots (815k of 836k in the two weeks to 2026-12-30), and every website number leaves them out.
-- Counting two weeks of real visits read all of them and took 1 to 3 seconds; this index holds only the real ones.
-- Built CONCURRENTLY so writes carry on meanwhile; that needs it to be the only statement in the file.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WebSession_human_startedAt_idx" ON "WebSession"("startedAt") WHERE NOT "isBot";
