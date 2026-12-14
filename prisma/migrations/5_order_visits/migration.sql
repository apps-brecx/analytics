-- Shopify's own record of the visits before each order (time, landing page, referrer, UTM tags),
-- used for orders our pixel did not see and for visits before the pixel existed.
-- A nullable column with no default is a catalogue change only, but it still needs a brief
-- exclusive lock on "Order": give up after 5 seconds instead of queueing behind a long query.
SET lock_timeout = '5s';
ALTER TABLE "Order" ADD COLUMN "visits" JSONB;
