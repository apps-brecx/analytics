SET lock_timeout = '5s';
-- A second ORDER agreement with no quantity and no money was counted as another order (2 orders, May and
-- June 2025, both Facebook & Instagram). Shopify's order count leaves it out; the mapping now does too.
UPDATE "SaleEntry" e SET counted = false
 WHERE e.kind = 'order' AND e.counted AND e.units = 0 AND e.gross = 0 AND e.discounts = 0
   AND EXISTS (SELECT 1 FROM "SaleEntry" x WHERE x."orderId" = e."orderId" AND x.counted AND x.id <> e.id AND x."happenedAt" <= e."happenedAt");
