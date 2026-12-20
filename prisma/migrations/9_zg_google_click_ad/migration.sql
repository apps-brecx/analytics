-- The Google ad behind each click (click_view.ad_group_ad), so an order can be tied to the exact ad.
ALTER TABLE "GoogleAdClick" ADD COLUMN IF NOT EXISTS "adId" TEXT;
