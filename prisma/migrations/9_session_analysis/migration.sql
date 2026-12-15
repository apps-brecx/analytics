-- Visit breakdowns written by Claude on request (src/lib/site/analysis.ts).
-- New table only; nothing else is touched or locked.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "SessionAnalysis" (
    "sessionId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "model" TEXT,
    "speed" TEXT,
    "report" JSONB,
    "sent" JSONB,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(8,4),
    "error" TEXT,
    "requestedBy" TEXT,
    CONSTRAINT "SessionAnalysis_pkey" PRIMARY KEY ("sessionId")
);
CREATE INDEX IF NOT EXISTS "SessionAnalysis_createdAt_idx" ON "SessionAnalysis"("createdAt");
