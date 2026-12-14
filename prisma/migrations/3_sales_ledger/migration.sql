-- CreateTable
CREATE TABLE "SaleEntry" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "happenedAt" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "gross" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discounts" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "returns" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "shipping" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxes" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "other" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "giftCards" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "units" INTEGER NOT NULL DEFAULT 0,
    "counted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "SaleEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SaleEntry_happenedAt_idx" ON "SaleEntry"("happenedAt");

-- CreateIndex
CREATE INDEX "SaleEntry_orderId_idx" ON "SaleEntry"("orderId");

-- AddForeignKey
ALTER TABLE "SaleEntry" ADD CONSTRAINT "SaleEntry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Stand-in rows from what each order already holds, so no card is empty while the
-- orders are re-read from Shopify (each re-read replaces its order's rows with Shopify's own).
INSERT INTO "SaleEntry" ("id", "orderId", "happenedAt", "kind", "gross", "discounts", "shipping", "taxes", "units", "counted")
SELECT 'seed-o-' || o."id", o."id", o."processedAt", 'order', o."grossSales", o."discounts", o."shippingCharged", o."taxes", o."units", true
  FROM "Order" o;

INSERT INTO "SaleEntry" ("id", "orderId", "happenedAt", "kind", "returns")
SELECT 'seed-r-' || o."id", o."id",
       COALESCE((SELECT MIN(r."createdAt") FROM "Refund" r WHERE r."orderId" = o."id"), o."processedAt"), 'refund', o."returns"
  FROM "Order" o WHERE o."returns" > 0;
