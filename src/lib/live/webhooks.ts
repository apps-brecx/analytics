// Shopify webhook subscriptions: which topics we listen to, and making sure
// Shopify has them pointed at this dashboard.
import { prisma } from "../db";
import { shopifyGql } from "../integrations/shopify";

/** Paid and fulfilled arrive as orders/updated, so they need no topic of their own. */
export const TOPICS = ["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_CANCELLED", "ORDERS_EDITED", "ORDERS_DELETE", "REFUNDS_CREATE", "ORDER_TRANSACTIONS_CREATE",
  // Checkouts: who the shopper is (email, phone, customer) the moment they type it, straight from
  // Shopify's servers, so an ad blocker or a closed tab cannot lose it. Used for identity only.
  "CHECKOUTS_CREATE", "CHECKOUTS_UPDATE"] as const;

/** Identity a checkout webhook carries: our visitor id from the cart attribute, plus email, phone and customer. */
export function checkoutIdentity(body: Record<string, unknown>) {
  const attrs = (Array.isArray(body.note_attributes) ? body.note_attributes : []) as { name?: string; value?: unknown }[];
  const vid = attrs.find((a) => a?.name === "_sa_vid")?.value;
  const addr = (k: string) => ((body[k] as Record<string, unknown> | null) ?? {}).phone as string | undefined;
  const customer = body.customer as { id?: number | string } | null | undefined;
  return {
    visitorId: typeof vid === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(vid) ? vid : null,
    email: typeof body.email === "string" ? body.email : null,
    phone: (typeof body.phone === "string" && body.phone) || addr("shipping_address") || addr("billing_address") || null,
    customerId: customer?.id != null ? String(customer.id) : null,
  };
}

export const webhookUri = () => `${(process.env.APP_URL || "https://analytics.syruvia.com").replace(/\/$/, "")}/api/webhooks/shopify`;

/** Which order a webhook is about, by topic. */
export function orderIdOf(topic: string, body: Record<string, unknown>): string | null {
  const pick = (v: unknown) => ((typeof v === "number" || typeof v === "string") && /^\d{1,30}$/.test(String(v)) ? String(v) : null);
  if (topic === "orders/edited") return pick((body.order_edit as Record<string, unknown> | undefined)?.order_id);
  if (topic === "refunds/create" || topic === "order_transactions/create") return pick(body.order_id);
  if (topic.startsWith("orders/")) return pick(body.id);
  return null;
}

export type WebhookState = { uri: string; topics: string[]; missing: string[]; errors: string[]; checkedAt: string };

/** Subscribe to any topic Shopify doesn't have yet. Safe to run as often as you like. */
export async function ensureWebhooks(): Promise<WebhookState> {
  const uri = webhookUri();
  const d = await shopifyGql<{ webhookSubscriptions: { nodes: { id: string; topic: string; uri: string }[] } }>(`{ webhookSubscriptions(first: 100) { nodes { id topic uri } } }`);
  const have = new Set(d.webhookSubscriptions.nodes.filter((n) => n.uri === uri).map((n) => n.topic));
  const errors: string[] = [];
  for (const topic of TOPICS) {
    if (have.has(topic)) continue;
    try {
      const r = await shopifyGql<{ webhookSubscriptionCreate: { userErrors: { message: string }[]; webhookSubscription: { id: string } | null } }>(
        `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) { webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { userErrors { message } webhookSubscription { id } } }`,
        { topic, sub: { uri, format: "JSON" } });
      if (r.webhookSubscriptionCreate.webhookSubscription) have.add(topic);
      else errors.push(`${topic}: ${r.webhookSubscriptionCreate.userErrors.map((e) => e.message).join("; ")}`);
    } catch (e) { errors.push(`${topic}: ${(e as Error).message}`); }
  }
  const state: WebhookState = { uri, topics: [...have].sort(), missing: TOPICS.filter((t) => !have.has(t)), errors, checkedAt: new Date().toISOString() };
  await prisma.setting.upsert({ where: { key: "shopify_webhooks" }, create: { key: "shopify_webhooks", value: state }, update: { value: state } });
  return state;
}
