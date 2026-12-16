-- Orders page: which discounts each order line carries (automatic discount titles and codes), the product's
-- "compare at" price when the order was placed, and discounts that apply to shipping only.
-- Columns with a constant default only change the table's definition. Each table is changed in its own
-- statement (the order sync writes both; holding both deadlocked on 2026-12-14), and each try waits at most
-- 3 seconds for its lock, then steps aside and tries again, so a long report query never makes the site queue.
DO $$
DECLARE tries int := 0;
BEGIN
  SET LOCAL lock_timeout = '3s';
  LOOP
    BEGIN
      ALTER TABLE "OrderLine" ADD COLUMN IF NOT EXISTS "promos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        ADD COLUMN IF NOT EXISTS "compareAt" DECIMAL(12,2);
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
      ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "shipPromos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
      EXIT;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      tries := tries + 1;
      IF tries >= 30 THEN RAISE; END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $$;
