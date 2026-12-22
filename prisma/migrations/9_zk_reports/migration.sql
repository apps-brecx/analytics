-- Custom reports: new tables only; nothing else is touched or locked.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "Report" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "ownerName" TEXT,
  "name" TEXT NOT NULL,
  "folder" TEXT NOT NULL DEFAULT '',
  "blocks" JSONB NOT NULL DEFAULT '[]',
  "team" TEXT NOT NULL DEFAULT 'none',
  "people" JSONB NOT NULL DEFAULT '[]',
  "linkToken" TEXT,
  "linkPassword" TEXT,
  "linkExpires" TIMESTAMP(3),
  "linkFrozen" JSONB,
  "isTemplate" BOOLEAN NOT NULL DEFAULT false,
  "description" TEXT,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Report_linkToken_key" ON "Report"("linkToken");
CREATE INDEX IF NOT EXISTS "Report_ownerId_idx" ON "Report"("ownerId");

CREATE TABLE IF NOT EXISTS "ReportMark" (
  "reportId" TEXT NOT NULL,
  "viewerId" TEXT NOT NULL,
  "starred" BOOLEAN NOT NULL DEFAULT false,
  "pinned" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "ReportMark_pkey" PRIMARY KEY ("reportId","viewerId")
);
CREATE INDEX IF NOT EXISTS "ReportMark_viewerId_idx" ON "ReportMark"("viewerId");

CREATE TABLE IF NOT EXISTS "ReportVersion" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "by" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "blocks" JSONB NOT NULL,
  CONSTRAINT "ReportVersion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ReportVersion_reportId_at_idx" ON "ReportVersion"("reportId","at");

CREATE TABLE IF NOT EXISTS "ReportSchedule" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "every" TEXT NOT NULL,
  "day" INTEGER NOT NULL DEFAULT 1,
  "hour" INTEGER NOT NULL DEFAULT 8,
  "to" TEXT[],
  "format" TEXT NOT NULL DEFAULT 'summary',
  "range" TEXT NOT NULL DEFAULT '7d',
  "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "lastSentAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ReportAlert" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "op" TEXT NOT NULL,
  "value" DOUBLE PRECISION NOT NULL,
  "days" INTEGER NOT NULL DEFAULT 1,
  "to" TEXT[],
  "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "lastFiredAt" TIMESTAMP(3),
  "lastValue" DOUBLE PRECISION,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReportAlert_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "ReportMark" ADD CONSTRAINT "ReportMark_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ReportVersion" ADD CONSTRAINT "ReportVersion_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ReportAlert" ADD CONSTRAINT "ReportAlert_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
