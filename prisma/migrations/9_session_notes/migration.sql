-- Notes on recorded visits. New table only.
CREATE TABLE IF NOT EXISTS "SessionNote" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "at" TIMESTAMP(3),
  "author" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SessionNote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SessionNote_sessionId_idx" ON "SessionNote"("sessionId");
