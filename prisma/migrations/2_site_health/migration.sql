-- AlterTable
ALTER TABLE "WebSession" ADD COLUMN     "deadClicks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "errors" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "exitPath" TEXT,
ADD COLUMN     "rageClicks" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Replay" (
    "sessionId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "chunks" INTEGER NOT NULL DEFAULT 0,
    "pages" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Replay_pkey" PRIMARY KEY ("sessionId")
);

-- CreateTable
CREATE TABLE "ReplayChunk" (
    "id" BIGSERIAL NOT NULL,
    "sessionId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL,
    "path" TEXT,
    "vw" INTEGER,
    "vh" INTEGER,
    "bytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "ReplayChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Replay_startedAt_idx" ON "Replay"("startedAt");

-- CreateIndex
CREATE INDEX "Replay_visitorId_idx" ON "Replay"("visitorId");

-- CreateIndex
CREATE INDEX "ReplayChunk_ts_idx" ON "ReplayChunk"("ts");

-- CreateIndex
CREATE INDEX "ReplayChunk_path_seq_ts_idx" ON "ReplayChunk"("path", "seq", "ts");

-- CreateIndex
CREATE UNIQUE INDEX "ReplayChunk_sessionId_page_seq_key" ON "ReplayChunk"("sessionId", "page", "seq");

-- CreateIndex
CREATE INDEX "Event_path_ts_idx" ON "Event"("path", "ts");


-- Fill the new friction counters and exit page for sessions recorded before this change.
UPDATE "WebSession" s SET "rageClicks" = e.rage, "deadClicks" = e.dead, "errors" = e.err
  FROM (SELECT "sessionId", COUNT(*) FILTER (WHERE type = 'rage_click')::int rage, COUNT(*) FILTER (WHERE type = 'dead_click')::int dead, COUNT(*) FILTER (WHERE type = 'js_error')::int err
          FROM "Event" WHERE type IN ('rage_click','dead_click','js_error') GROUP BY 1) e
 WHERE e."sessionId" = s.id;
UPDATE "WebSession" s SET "exitPath" = e.path
  FROM (SELECT DISTINCT ON ("sessionId") "sessionId", path FROM "Event" WHERE type = 'page_view' AND path IS NOT NULL ORDER BY "sessionId", ts DESC) e
 WHERE e."sessionId" = s.id;
