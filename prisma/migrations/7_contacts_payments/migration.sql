-- What Shopify's payments say for each order (received, refunded, refunds still pending, current total) and its email;
-- customer contact details (shown and searchable only in the owner's browser).
--
-- Adding a column needs a brief exclusive lock. So that a long report query can't make everything queue behind
-- this migration, each try waits at most 3 seconds for the lock, then steps aside and tries again (up to 2 minutes).
DO $$
DECLARE tries int := 0;
BEGIN
  SET LOCAL lock_timeout = '3s';
  LOOP
    BEGIN
      ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "email" TEXT, ADD COLUMN IF NOT EXISTS "paidAmount" DECIMAL(12,2),
        ADD COLUMN IF NOT EXISTS "refundedAmount" DECIMAL(12,2), ADD COLUMN IF NOT EXISTS "refundPending" DECIMAL(12,2),
        ADD COLUMN IF NOT EXISTS "currentTotal" DECIMAL(12,2);
      ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "email" TEXT, ADD COLUMN IF NOT EXISTS "firstName" TEXT,
        ADD COLUMN IF NOT EXISTS "lastName" TEXT, ADD COLUMN IF NOT EXISTS "phone" TEXT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      tries := tries + 1;
      IF tries >= 30 THEN RAISE; END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $$;
