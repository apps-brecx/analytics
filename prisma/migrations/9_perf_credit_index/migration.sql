-- Speed: model totals (Summary, Attribution, channel pages) read one model's credits for a set of orders.
-- This index holds everything those sums need, so they no longer read the much larger table itself.
-- Built CONCURRENTLY so writes carry on meanwhile; that needs it to be the only statement in the file.
-- (Not in schema.prisma: Prisma cannot describe INCLUDE columns.)
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AttributionCredit_model_window_orderId_idx" ON "AttributionCredit"("model", "window", "orderId") INCLUDE ("channel", "platform", "campaignId", "adsetId", "adId", "weight", "revenue", "profit", "isNewCustomer");
