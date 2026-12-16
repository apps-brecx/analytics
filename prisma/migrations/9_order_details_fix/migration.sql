-- Website orders saved before Shopify had finished their journey record were stored as if they were the
-- customer's first order and as if Shopify had no visit for them. Correct both once; from now on new orders
-- wait for Shopify's record (filled by the live "order-journeys" task) and count the position themselves.
SET lock_timeout = '5s';

-- 1. Which order this is for the customer: the customer's orders up to and including this one (the count
--    Shopify's own index gives), for website orders of the last 30 days whose stored position differs.
UPDATE "Order" o
   SET "customerOrderIndex" = x.real, "isFirstOrder" = (x.real = 1)
  FROM (SELECT o2.id, (SELECT COUNT(*) FROM "Order" p WHERE p."customerId" = o2."customerId" AND NOT p.test AND p."processedAt" <= o2."processedAt")::int AS real
          FROM "Order" o2
         WHERE o2."customerId" IS NOT NULL AND NOT o2.test AND o2."channelKey" = 'online_store' AND o2."processedAt" >= now() - interval '30 days') x
 WHERE o.id = x.id AND o."customerOrderIndex" <> x.real;

-- 2. Visit record: website orders of the last 3 days stored with an empty record are asked from Shopify again.
UPDATE "Order"
   SET visits = NULL
 WHERE "sourceName" = 'web' AND NOT test AND "processedAt" >= now() - interval '3 days'
   AND "landingSite" IS NULL AND visits IS NOT NULL AND visits->'first' = 'null'::jsonb AND visits->'last' = 'null'::jsonb;
