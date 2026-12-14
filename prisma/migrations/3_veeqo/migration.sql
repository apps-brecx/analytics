-- Shipping labels read straight from Veeqo, and Inventory Hub's figure kept beside them.
-- Adding a column needs a brief exclusive lock on "Order". If a long-running query holds the table,
-- give up after 5 seconds instead of queueing: a queued ALTER makes every other query on "Order" wait behind it.
SET lock_timeout = '5s';
ALTER TABLE "Order" ADD COLUMN "hubShippingCost" DECIMAL(12,2);
UPDATE "Order" SET "hubShippingCost" = "shippingCost" WHERE "shippingCost" IS NOT NULL AND "shippingSource" IS NOT NULL AND "shippingSource" <> 'rule';

CREATE TABLE "ShippingLabel" (
    "id" TEXT NOT NULL,
    "veeqoOrderId" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "channel" TEXT,
    "channelType" TEXT,
    "orderId" TEXT,
    "cost" DECIMAL(12,2),
    "currency" TEXT,
    "carrier" TEXT,
    "service" TEXT,
    "tracking" TEXT,
    "shippedAt" TIMESTAMP(3),
    "orderCreatedAt" TIMESTAMP(3),
    "orderStatus" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShippingLabel_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ShippingLabel_veeqoOrderId_idx" ON "ShippingLabel"("veeqoOrderId");
CREATE INDEX "ShippingLabel_orderId_idx" ON "ShippingLabel"("orderId");
CREATE INDEX "ShippingLabel_shippedAt_idx" ON "ShippingLabel"("shippedAt");
