-- Ad spend per hour of the store's day, for one-day charts. New table only: no lock on anything else.
CREATE TABLE IF NOT EXISTS "AdSpendHourly" (
  "platform" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "hour" INTEGER NOT NULL,
  "spend" DECIMAL(12,2) NOT NULL DEFAULT 0,
  CONSTRAINT "AdSpendHourly_pkey" PRIMARY KEY ("platform", "accountId", "date", "hour")
);
CREATE INDEX IF NOT EXISTS "AdSpendHourly_date_idx" ON "AdSpendHourly"("date");
