-- AI apps connected to the dashboard's data (Connections page): a new table only; nothing else is touched.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "AiApp" (
  "id" TEXT NOT NULL,
  "personId" TEXT NOT NULL,
  "sid" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "redirectUri" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "challenge" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "codeExpiresAt" TIMESTAMP(3) NOT NULL,
  "connectedAt" TIMESTAMP(3),
  "refreshN" INTEGER NOT NULL DEFAULT 0,
  "refreshedAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  "calls" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiApp_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiApp_personId_fkey" FOREIGN KEY ("personId") REFERENCES "TeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "AiApp_codeHash_key" ON "AiApp"("codeHash");
CREATE INDEX IF NOT EXISTS "AiApp_personId_idx" ON "AiApp"("personId");
