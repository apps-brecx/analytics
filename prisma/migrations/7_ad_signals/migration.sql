-- Ad signals: audiences kept in Meta and Google, purchases sent to Google, privacy flags.
-- New tables, plus one nullable column on WebSession (the browser user agent, needed by Meta's Conversions API).
CREATE TABLE "AdAudience" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "segment" TEXT NOT NULL,
    "externalId" TEXT,
    "size" INTEGER NOT NULL DEFAULT 0,
    "syncedAt" TIMESTAMP(3),
    "error" TEXT,
    CONSTRAINT "AdAudience_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdAudienceMember" (
    "audienceId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    CONSTRAINT "AdAudienceMember_pkey" PRIMARY KEY ("audienceId", "hash")
);
ALTER TABLE "AdAudienceMember" ADD CONSTRAINT "AdAudienceMember_audienceId_fkey" FOREIGN KEY ("audienceId") REFERENCES "AdAudience"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AdConversionSent" (
    "platform" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "error" TEXT,
    CONSTRAINT "AdConversionSent_pkey" PRIMARY KEY ("platform", "orderId")
);

CREATE TABLE "CustomerPrivacy" (
    "customerId" TEXT NOT NULL,
    "dataSaleOptOut" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerPrivacy_pkey" PRIMARY KEY ("customerId")
);

-- WebSession is busy (every page view writes to it): give up quickly instead of queueing behind writers.
SET lock_timeout = '5s';
ALTER TABLE "WebSession" ADD COLUMN "userAgent" TEXT;
