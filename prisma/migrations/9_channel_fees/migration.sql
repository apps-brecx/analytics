-- Marketplace commission per order (Faire's own figure from the order, else a fee % rule per sales channel).
-- Adding nullable columns only changes the table's definition; the lock is brief, and it gives up after 5 s
-- instead of queuing behind a long query (see 3_veeqo).
SET lock_timeout = '5s';

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "channelFees" DECIMAL(12,2);
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "channelFeesSource" TEXT;
