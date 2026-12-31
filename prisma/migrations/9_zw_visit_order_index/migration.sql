-- Reports break sales down by the visit the order came from (referrer, device, landing page...), which looks a visit up
-- by its order. Without this the database read every saved visit, bots included. Holds only visits with an order.
-- Built CONCURRENTLY so writes carry on meanwhile; that needs it to be the only statement in the file.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WebSession_orderId_idx" ON "WebSession"("orderId") WHERE "orderId" IS NOT NULL;
