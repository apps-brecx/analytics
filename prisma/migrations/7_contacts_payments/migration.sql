-- What Shopify's payments say for each order (received, refunded, refunds still pending, current total) and its email;
-- customer contact details (shown and searchable only in the owner's browser).
--
-- Adding a column needs a brief exclusive lock. Each table is changed in its own statement (its own transaction),
-- so this never holds one table while waiting for the other: the order sync writes both, and holding both
-- deadlocked on 2026-12-14. Each try waits at most 3 seconds for its lock, then steps aside and tries again,
-- for up to about a minute, so a long report query never makes the site queue behind it.
DO $$
DECLARE tries int := 0;
BEGIN
  SET LOCAL lock_timeout = '3s';
  LOOP
    BEGIN
      ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "email" TEXT, ADD COLUMN IF NOT EXISTS "firstName" TEXT,
        ADD COLUMN IF NOT EXISTS "lastName" TEXT, ADD COLUMN IF NOT EXISTS "phone" TEXT;
      EXIT;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      tries := tries + 1;
      IF tries >= 30 THEN RAISE; END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $$;

DO $$
DECLARE tries int := 0;
BEGIN
  SET LOCAL lock_timeout = '3s';
  LOOP
    BEGIN
      ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "email" TEXT, ADD COLUMN IF NOT EXISTS "paidAmount" DECIMAL(12,2),
        ADD COLUMN IF NOT EXISTS "refundedAmount" DECIMAL(12,2), ADD COLUMN IF NOT EXISTS "refundPending" DECIMAL(12,2),
        ADD COLUMN IF NOT EXISTS "currentTotal" DECIMAL(12,2);
      EXIT;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      tries := tries + 1;
      IF tries >= 30 THEN RAISE; END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $$;
