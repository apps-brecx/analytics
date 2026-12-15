-- Saved lists (Lists page): new tables only; nothing else is touched or locked.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "SavedList" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "ownerName" TEXT,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "shared" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SavedList_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SavedList_ownerId_idx" ON "SavedList"("ownerId");

CREATE TABLE IF NOT EXISTS "SavedListItem" (
  "listId" TEXT NOT NULL,
  "refId" TEXT NOT NULL,
  "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SavedListItem_pkey" PRIMARY KEY ("listId","refId")
);

DO $$ BEGIN
  ALTER TABLE "SavedListItem" ADD CONSTRAINT "SavedListItem_listId_fkey" FOREIGN KEY ("listId") REFERENCES "SavedList"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
