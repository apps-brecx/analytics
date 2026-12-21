-- Build-a-bundle lines: the SKUs picked inside the bundle (line properties _item_sku_1.._item_sku_N), so the line can be costed.
ALTER TABLE "OrderLine" ADD COLUMN "parts" TEXT[] DEFAULT ARRAY[]::TEXT[];
