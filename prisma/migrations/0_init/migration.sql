-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SyncStatus" (
    "source" TEXT NOT NULL,
    "ranAt" TIMESTAMP(3),
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "message" TEXT,
    "cursor" TEXT,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncStatus_pkey" PRIMARY KEY ("source")
);

-- CreateTable
CREATE TABLE "SalesChannel" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "included" BOOLEAN NOT NULL DEFAULT true,
    "orderCount" INTEGER NOT NULL DEFAULT 0,
    "firstSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesChannel_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ChannelSet" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keys" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "emailHash" TEXT,
    "phoneHash" TEXT,
    "createdAt" TIMESTAMP(3),
    "firstOrderAt" TIMESTAMP(3),
    "lastOrderAt" TIMESTAMP(3),
    "ordersCount" INTEGER NOT NULL DEFAULT 0,
    "totalSpent" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "firstChannel" TEXT,
    "firstProduct" TEXT,
    "country" TEXT,
    "province" TEXT,
    "tags" TEXT[],

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "test" BOOLEAN NOT NULL DEFAULT false,
    "channelKey" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,
    "sourceName" TEXT,
    "financialStatus" TEXT,
    "fulfillmentStatus" TEXT,
    "customerId" TEXT,
    "emailHash" TEXT,
    "isFirstOrder" BOOLEAN NOT NULL DEFAULT false,
    "customerOrderIndex" INTEGER NOT NULL DEFAULT 1,
    "grossSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discounts" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "returns" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "netSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "shippingCharged" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxes" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "units" INTEGER NOT NULL DEFAULT 0,
    "cogs" DECIMAL(12,2),
    "uncostedLines" INTEGER NOT NULL DEFAULT 0,
    "shippingCost" DECIMAL(12,2),
    "shippingSource" TEXT,
    "paymentFees" DECIMAL(12,2),
    "gateway" TEXT,
    "discountCodes" TEXT[],
    "landingSite" TEXT,
    "referringSite" TEXT,
    "visitorId" TEXT,
    "checkoutToken" TEXT,
    "country" TEXT,
    "province" TEXT,
    "tags" TEXT[],
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderLine" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "sku" TEXT,
    "title" TEXT NOT NULL,
    "variant" TEXT,
    "quantity" INTEGER NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(12,4),

    CONSTRAINT "OrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "restocked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "handle" TEXT,
    "productType" TEXT,
    "vendor" TEXT,
    "status" TEXT,
    "imageUrl" TEXT,
    "createdAt" TIMESTAMP(3),

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Variant" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sku" TEXT,
    "title" TEXT,
    "price" DECIMAL(12,2),
    "inventory" INTEGER,

    CONSTRAINT "Variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnitCost" (
    "id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "cost" DECIMAL(12,4) NOT NULL,
    "parts" JSONB,
    "source" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnitCost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseRule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'other',
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(12,4) NOT NULL,
    "fixedAdd" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "channelKeys" TEXT[],
    "gateway" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManualSpend" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManualSpend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdAccount" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "AdAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdEntity" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "campaignId" TEXT,
    "adsetId" TEXT,
    "name" TEXT NOT NULL,
    "status" TEXT,
    "objective" TEXT,
    "thumbnail" TEXT,
    "creativeId" TEXT,
    "landingUrl" TEXT,
    "format" TEXT,
    "createdTime" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdEntity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdStatDaily" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "accountId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "adsetId" TEXT,
    "adId" TEXT,
    "spend" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "reach" INTEGER,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "video3s" INTEGER,
    "videoP50" INTEGER,
    "videoP100" INTEGER,
    "platPurchases" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "platValue" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "platPurchasesClick" DOUBLE PRECISION,
    "platValueClick" DECIMAL(12,2),
    "platPurchasesView" DOUBLE PRECISION,
    "platValueView" DECIMAL(12,2),

    CONSTRAINT "AdStatDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailStatDaily" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "unsubscribes" INTEGER NOT NULL DEFAULT 0,
    "platRevenue" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "platOrders" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EmailStatDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Person" (
    "id" TEXT NOT NULL,
    "emailHash" TEXT,
    "customerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Visitor" (
    "id" TEXT NOT NULL,
    "personId" TEXT,
    "firstSeen" TIMESTAMP(3) NOT NULL,
    "lastSeen" TIMESTAMP(3) NOT NULL,
    "firstChannel" TEXT,

    CONSTRAINT "Visitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebSession" (
    "id" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "landingPage" TEXT,
    "referrer" TEXT,
    "channel" TEXT NOT NULL,
    "source" TEXT,
    "medium" TEXT,
    "campaign" TEXT,
    "content" TEXT,
    "term" TEXT,
    "clickIdType" TEXT,
    "clickId" TEXT,
    "adId" TEXT,
    "device" TEXT,
    "browser" TEXT,
    "os" TEXT,
    "country" TEXT,
    "region" TEXT,
    "pageviews" INTEGER NOT NULL DEFAULT 0,
    "events" INTEGER NOT NULL DEFAULT 0,
    "engagedMs" INTEGER NOT NULL DEFAULT 0,
    "maxStep" INTEGER NOT NULL DEFAULT 0,
    "isBot" BOOLEAN NOT NULL DEFAULT false,
    "orderId" TEXT,
    "revenue" DECIMAL(12,2),

    CONSTRAINT "WebSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Event" (
    "id" BIGSERIAL NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "visitorId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "path" TEXT,
    "url" TEXT,
    "props" JSONB,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Touchpoint" (
    "id" TEXT NOT NULL,
    "personKey" TEXT NOT NULL,
    "visitorId" TEXT,
    "sessionId" TEXT,
    "ts" TIMESTAMP(3) NOT NULL,
    "channel" TEXT NOT NULL,
    "platform" TEXT,
    "campaignId" TEXT,
    "adsetId" TEXT,
    "adId" TEXT,
    "isClick" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Touchpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttributionCredit" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "window" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "platform" TEXT,
    "campaignId" TEXT,
    "adsetId" TEXT,
    "adId" TEXT,
    "weight" DOUBLE PRECISION NOT NULL,
    "revenue" DECIMAL(12,2) NOT NULL,
    "profit" DECIMAL(12,2),
    "isNewCustomer" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AttributionCredit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SurveyResponse" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "other" TEXT,
    "source" TEXT NOT NULL DEFAULT 'thank-you',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SurveyResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Anomaly" (
    "id" TEXT NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metric" TEXT NOT NULL,
    "segment" JSONB,
    "period" TEXT NOT NULL,
    "expected" DOUBLE PRECISION NOT NULL,
    "actual" DOUBLE PRECISION NOT NULL,
    "zScore" DOUBLE PRECISION NOT NULL,
    "direction" TEXT NOT NULL,
    "evidence" JSONB,
    "explanation" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',

    CONSTRAINT "Anomaly_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Insight" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "impact" DOUBLE PRECISION,
    "data" JSONB,

    CONSTRAINT "Insight_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChannelSet_name_key" ON "ChannelSet"("name");

-- CreateIndex
CREATE INDEX "Customer_emailHash_idx" ON "Customer"("emailHash");

-- CreateIndex
CREATE INDEX "Customer_firstOrderAt_idx" ON "Customer"("firstOrderAt");

-- CreateIndex
CREATE INDEX "Order_processedAt_idx" ON "Order"("processedAt");

-- CreateIndex
CREATE INDEX "Order_channelKey_processedAt_idx" ON "Order"("channelKey", "processedAt");

-- CreateIndex
CREATE INDEX "Order_customerId_idx" ON "Order"("customerId");

-- CreateIndex
CREATE INDEX "Order_visitorId_idx" ON "Order"("visitorId");

-- CreateIndex
CREATE INDEX "Order_checkoutToken_idx" ON "Order"("checkoutToken");

-- CreateIndex
CREATE INDEX "OrderLine_orderId_idx" ON "OrderLine"("orderId");

-- CreateIndex
CREATE INDEX "OrderLine_productId_idx" ON "OrderLine"("productId");

-- CreateIndex
CREATE INDEX "OrderLine_sku_idx" ON "OrderLine"("sku");

-- CreateIndex
CREATE INDEX "Refund_createdAt_idx" ON "Refund"("createdAt");

-- CreateIndex
CREATE INDEX "Variant_sku_idx" ON "Variant"("sku");

-- CreateIndex
CREATE INDEX "UnitCost_sku_effectiveFrom_idx" ON "UnitCost"("sku", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "UnitCost_sku_effectiveFrom_source_key" ON "UnitCost"("sku", "effectiveFrom", "source");

-- CreateIndex
CREATE INDEX "AdEntity_platform_level_externalId_idx" ON "AdEntity"("platform", "level", "externalId");

-- CreateIndex
CREATE INDEX "AdStatDaily_date_idx" ON "AdStatDaily"("date");

-- CreateIndex
CREATE UNIQUE INDEX "AdStatDaily_platform_date_campaignId_adsetId_adId_key" ON "AdStatDaily"("platform", "date", "campaignId", "adsetId", "adId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailStatDaily_source_kind_externalId_date_key" ON "EmailStatDaily"("source", "kind", "externalId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Person_emailHash_key" ON "Person"("emailHash");

-- CreateIndex
CREATE INDEX "Visitor_personId_idx" ON "Visitor"("personId");

-- CreateIndex
CREATE INDEX "WebSession_startedAt_idx" ON "WebSession"("startedAt");

-- CreateIndex
CREATE INDEX "WebSession_visitorId_startedAt_idx" ON "WebSession"("visitorId", "startedAt");

-- CreateIndex
CREATE INDEX "WebSession_channel_startedAt_idx" ON "WebSession"("channel", "startedAt");

-- CreateIndex
CREATE INDEX "Event_ts_idx" ON "Event"("ts");

-- CreateIndex
CREATE INDEX "Event_sessionId_ts_idx" ON "Event"("sessionId", "ts");

-- CreateIndex
CREATE INDEX "Event_type_ts_idx" ON "Event"("type", "ts");

-- CreateIndex
CREATE INDEX "Touchpoint_personKey_ts_idx" ON "Touchpoint"("personKey", "ts");

-- CreateIndex
CREATE INDEX "AttributionCredit_model_window_channel_idx" ON "AttributionCredit"("model", "window", "channel");

-- CreateIndex
CREATE INDEX "AttributionCredit_orderId_idx" ON "AttributionCredit"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "SurveyResponse_orderId_key" ON "SurveyResponse"("orderId");

-- CreateIndex
CREATE INDEX "Anomaly_detectedAt_idx" ON "Anomaly"("detectedAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLine" ADD CONSTRAINT "OrderLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visitor" ADD CONSTRAINT "Visitor_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebSession" ADD CONSTRAINT "WebSession_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "Visitor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributionCredit" ADD CONSTRAINT "AttributionCredit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

