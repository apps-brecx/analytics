ALTER TABLE "Order" ADD COLUMN "payoutFees" DECIMAL(12,2);

CREATE TABLE "PayoutTxn" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "fee" DECIMAL(12,2) NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PayoutTxn_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PayoutTxn_orderId_idx" ON "PayoutTxn"("orderId");
CREATE INDEX "PayoutTxn_at_idx" ON "PayoutTxn"("at");
