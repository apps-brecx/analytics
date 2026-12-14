SET lock_timeout = '5s';
-- Units of a line that carry a product cost: not refunded before shipping, not returned to stock. NULL = quantity.
ALTER TABLE "OrderLine" ADD COLUMN "costQuantity" INTEGER;
