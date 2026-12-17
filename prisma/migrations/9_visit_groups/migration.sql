SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS "VisitGroupAnalysis" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL,
  "sessionIds" TEXT[],
  "listId" TEXT,
  "requestedBy" TEXT,
  "model" TEXT,
  "report" JSONB,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "costUsd" DECIMAL(8,4),
  "error" TEXT,
  CONSTRAINT "VisitGroupAnalysis_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "VisitGroupAnalysis_createdAt_idx" ON "VisitGroupAnalysis"("createdAt");
CREATE INDEX IF NOT EXISTS "VisitGroupAnalysis_listId_idx" ON "VisitGroupAnalysis"("listId");
