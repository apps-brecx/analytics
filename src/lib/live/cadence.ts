/** How often each source is refreshed, and why it can't be faster. Shown on the Data health page. */
export const CADENCE: { source: string; label: string; how: string }[] = [
  { source: "shopify-webhooks", label: "Shopify orders, refunds, edits", how: "Instant: Shopify sends each change as it happens. A check every 2 minutes catches anything missed." },
  { source: "attribution-live", label: "Attribution and profit per order", how: "Instant: worked out as each order lands. The model itself is refitted hourly." },
  { source: "inventory-hub", label: "Product and label costs (Inventory Hub)", how: "Every 5 minutes. Inventory Hub can't push changes, so we ask." },
  { source: "impact", label: "Affiliate commissions (Impact)", how: "Every 30 minutes for the last 7 days; every hour the last 60 days are read again, since Impact approves or reverses commissions for weeks after a sale." },
  { source: "veeqo", label: "Shipping label prices (Veeqo)", how: "Every 5 minutes, read from Veeqo itself. Carrier re-weigh adjustments billed later are not in Veeqo's API." },
  { source: "meta", label: "Meta ad spend", how: "Every 5 minutes. Meta has no push and its own numbers trail by about 15 minutes." },
  { source: "google", label: "Google Ads spend", how: "Every 10 minutes once connected, so Google's daily limit on reads lasts all day. Google's own numbers trail by up to 3 hours." },
  { source: "tiktok", label: "TikTok ad spend", how: "Every 5 minutes once connected." },
  { source: "klaviyo", label: "Klaviyo email and SMS", how: "Every 15 minutes. Klaviyo allows about 225 report requests a day." },
  { source: "shopify-products", label: "Shopify products and stock", how: "Every 5 minutes (changed products only)." },
];
