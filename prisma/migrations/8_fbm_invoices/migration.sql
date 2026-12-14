-- Carrier invoices from the FBM app and each order's share of the billed-vs-label difference.
-- New tables only; nothing else is touched or locked.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "ShippingInvoice" (
  "id" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "invoiceNumber" TEXT NOT NULL,
  "invoiceDate" DATE,
  "periodFrom" DATE,
  "periodTo" DATE,
  "month" TEXT NOT NULL,
  "total" DECIMAL(12,2) NOT NULL,
  "refund" DECIMAL(12,2) NOT NULL,
  "unmatched" DECIMAL(12,2) NOT NULL,
  "shipments" INTEGER,
  "matched" INTEGER,
  "partial" BOOLEAN NOT NULL,
  "byChannel" JSONB NOT NULL,
  "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingInvoice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ShippingInvoice_month_idx" ON "ShippingInvoice"("month");

CREATE TABLE IF NOT EXISTS "ShippingAdjustment" (
  "orderId" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "amount" DECIMAL(12,4) NOT NULL,
  CONSTRAINT "ShippingAdjustment_pkey" PRIMARY KEY ("orderId")
);
CREATE INDEX IF NOT EXISTS "ShippingAdjustment_month_idx" ON "ShippingAdjustment"("month");
