SET lock_timeout = '5s';
CREATE INDEX IF NOT EXISTS "Touchpoint_sessionId_idx" ON "Touchpoint"("sessionId");
