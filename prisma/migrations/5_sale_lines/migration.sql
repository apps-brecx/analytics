-- Per-product sales lines (Shopify's sales data by product), for the Products page and its check against Shopify.
-- The foreign key needs a short lock on "Order" that only waits for writes in progress (reads carry on).
-- Give up after 5 seconds rather than queue (a queued lock holds up writes behind it); the job runner marks a failed run rolled back so the next deploy retries.
SET lock_timeout = '5s';

CREATE TABLE "SaleLine" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "happenedAt" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "gross" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discounts" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "returns" DECIMAL(12,2) NOT NULL DEFAULT 0,

    CONSTRAINT "SaleLine_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SaleLine_happenedAt_idx" ON "SaleLine"("happenedAt");
CREATE INDEX "SaleLine_orderId_idx" ON "SaleLine"("orderId");
CREATE INDEX "SaleLine_lineId_idx" ON "SaleLine"("lineId");

ALTER TABLE "SaleLine" ADD CONSTRAINT "SaleLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Stand-in rows from the stored order lines until each order is re-read from Shopify.
INSERT INTO "SaleLine" ("id", "orderId", "lineId", "happenedAt", "kind", "quantity", "gross", "discounts")
SELECT 'seed-' || l."id", l."orderId", l."id", o."processedAt", 'order', l."quantity", l."price" * l."quantity", l."discount"
  FROM "OrderLine" l JOIN "Order" o ON o."id" = l."orderId";
