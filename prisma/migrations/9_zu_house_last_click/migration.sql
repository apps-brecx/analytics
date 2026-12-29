-- Our model now gives half of each order to the last click that wasn't a direct visit (HOUSE_LAST_CLICK in lib/attribution.ts).
-- The attribution runs rework 30 days hourly and 120 nightly; this brings every stored order over at once, older ones included,
-- so dates before and after the change compare like with like. Orders where both halves agree already are left alone.
CREATE TEMP TABLE house_mix ON COMMIT DROP AS
WITH c AS (
  SELECT "orderId", "window", model, channel, platform, "campaignId", "adsetId", "adId", weight, profit, "isNewCustomer"
    FROM "AttributionCredit" WHERE model IN ('house', 'last_non_direct')
), k AS (
  SELECT "orderId", "window" FROM c GROUP BY 1, 2
  HAVING bool_or(model = 'house') AND bool_or(model = 'last_non_direct') AND count(*) FILTER (WHERE model = 'house') > 1
)
SELECT c."orderId", c."window", c.channel, c.platform, c."campaignId", c."adsetId", c."adId", sum(c.weight) / 2 AS weight,
       bool_or(c."isNewCustomer") AS "isNewCustomer", bool_or(c.profit IS NOT NULL) AS has_profit
  FROM c JOIN k USING ("orderId", "window") GROUP BY 1, 2, 3, 4, 5, 6, 7;

DELETE FROM "AttributionCredit" a USING (SELECT DISTINCT "orderId", "window" FROM house_mix) m
 WHERE a.model = 'house' AND a."orderId" = m."orderId" AND a."window" = m."window";

INSERT INTO "AttributionCredit" (id, "orderId", model, "window", channel, platform, "campaignId", "adsetId", "adId", weight, revenue, profit, "isNewCustomer")
SELECT gen_random_uuid()::text, m."orderId", 'house', m."window", m.channel, m.platform, m."campaignId", m."adsetId", m."adId", m.weight,
       round((o."netSales" * m.weight::numeric), 2),
       CASE WHEN m.has_profit THEN round((o."netSales" + o."shippingCharged" - COALESCE(o.cogs, 0) - COALESCE(o."shippingCost", 0) - COALESCE(o."paymentFees", 0) - COALESCE(o."channelFees", 0)) * m.weight::numeric, 2) END,
       m."isNewCustomer"
  FROM house_mix m JOIN "Order" o ON o.id = m."orderId";
