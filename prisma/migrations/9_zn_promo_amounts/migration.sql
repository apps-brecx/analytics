-- Discounts page: how much each of a line's discounts took off, in the same order as "promos" (a line can carry an
-- automatic discount and a code at once). A constant default only changes the table's definition. Each try waits at most
-- 3 seconds for its lock, then steps aside and tries again, so a long report query never makes the site queue.
DO $$
DECLARE tries int := 0;
BEGIN
  SET LOCAL lock_timeout = '3s';
  LOOP
    BEGIN
      ALTER TABLE "OrderLine" ADD COLUMN IF NOT EXISTS "promoAmounts" DECIMAL(12,2)[] NOT NULL DEFAULT ARRAY[]::DECIMAL(12,2)[];
      EXIT;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      tries := tries + 1;
      IF tries >= 30 THEN RAISE; END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $$;
