SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS "GoogleAdClick" (
  "gclid" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "adGroupId" TEXT,
  "keyword" TEXT,
  "matchType" TEXT,
  "device" TEXT,
  "network" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GoogleAdClick_pkey" PRIMARY KEY ("gclid")
);
CREATE INDEX IF NOT EXISTS "GoogleAdClick_date_campaignId_idx" ON "GoogleAdClick"("date", "campaignId");
CREATE TABLE IF NOT EXISTS "GoogleSearchTerm" (
  "id" BIGSERIAL NOT NULL,
  "accountId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "level" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "adGroupId" TEXT NOT NULL DEFAULT '',
  "keyword" TEXT NOT NULL DEFAULT '',
  "device" TEXT NOT NULL DEFAULT '',
  "term" TEXT NOT NULL,
  "clicks" INTEGER NOT NULL,
  "impressions" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "GoogleSearchTerm_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "GoogleSearchTerm_date_campaignId_idx" ON "GoogleSearchTerm"("date", "campaignId");
CREATE TABLE IF NOT EXISTS "GscSearch" (
  "id" BIGSERIAL NOT NULL,
  "date" TEXT NOT NULL,
  "page" TEXT NOT NULL,
  "device" TEXT NOT NULL,
  "query" TEXT NOT NULL,
  "clicks" INTEGER NOT NULL,
  "impressions" INTEGER NOT NULL,
  "position" DOUBLE PRECISION,
  CONSTRAINT "GscSearch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "GscSearch_date_page_idx" ON "GscSearch"("date", "page");
CREATE TABLE IF NOT EXISTS "VisitSearch" (
  "sessionId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "how" TEXT NOT NULL,
  "exact" BOOLEAN NOT NULL,
  "terms" JSONB NOT NULL,
  "keyword" TEXT,
  "matchType" TEXT,
  "hidden" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VisitSearch_pkey" PRIMARY KEY ("sessionId")
);
CREATE TABLE IF NOT EXISTS "GaAdQuery" (
  "id" BIGSERIAL NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  "page" TEXT NOT NULL,
  "device" TEXT NOT NULL,
  "country" TEXT NOT NULL,
  "query" TEXT NOT NULL,
  "campaign" TEXT NOT NULL DEFAULT '',
  "sessions" INTEGER NOT NULL,
  CONSTRAINT "GaAdQuery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "GaAdQuery_at_idx" ON "GaAdQuery"("at");
