-- Saved cards (My cards on the Reports page): a new table only; nothing else is touched or locked.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "SavedCard" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "block" JSONB NOT NULL,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SavedCard_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SavedCard_ownerId_idx" ON "SavedCard"("ownerId");
