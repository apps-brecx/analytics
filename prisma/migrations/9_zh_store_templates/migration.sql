-- Which Shopify template (layout) each product and collection uses, so Website > Pages can group pages that share one.
CREATE TABLE IF NOT EXISTS "StoreTemplate" (
  "kind" TEXT NOT NULL,
  "handle" TEXT NOT NULL,
  "template" TEXT,
  "title" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StoreTemplate_pkey" PRIMARY KEY ("kind", "handle")
);
