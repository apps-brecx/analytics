// Shopify Admin GraphQL: orders, customers, products, sessions.
// Auth: the token from Connect Shopify (Connections page), or SHOPIFY_ADMIN_TOKEN,
// or the app's client id + secret (Dev Dashboard app, client-credentials grant).
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { shopifyCreds } from "../connect/creds";
import { prisma } from "../db";
import { salesChannelKey } from "../channels";


/**
 * The items inside a Build a Bundle line: the bundle app writes each picked item's SKU as a hidden line property
 * "_item_sku_1".."_item_sku_N" (one per unit in the bundle). Empty for any other line.
 */
export function bundleParts(attrs: { key: string; value: string | null }[] | null | undefined): string[] {
  return (attrs ?? [])
    .map((a) => ({ n: Number(/^_item_sku_(\d+)$/.exec(a.key)?.[1]), v: (a.value ?? "").trim() }))
    .filter((a) => Number.isFinite(a.n) && a.v)
    .sort((a, b) => a.n - b.n)
    .map((a) => a.v.slice(0, 64))
    .slice(0, 50);
}

export const API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-10";

let cached: { token: string; exp: number } | null = null;
async function token(): Promise<{ shop: string; token: string }> {
  const c = await shopifyCreds();
  if (c.accessToken) return { shop: c.shop, token: c.accessToken };
  if (cached && cached.exp > Date.now() + 60_000) return { shop: c.shop, token: cached.token };
  const id = c.clientId, secret = c.clientSecret;
  if (!id || !secret) throw new Error("Shopify is not connected: press Connect Shopify on the Connections page");
  const r = await fetch(`https://${c.shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  if (!r.ok) throw new Error(`Shopify token ${r.status}: ${await r.text()}`);
  const j = (await r.json()) as { access_token: string; expires_in?: number };
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return { shop: c.shop, token: cached.token };
}

type GqlCost = { requestedQueryCost?: number; throttleStatus?: { maximumAvailable?: number; currentlyAvailable?: number; restoreRate?: number } };
const sleep = (ms: number) => new Promise((s) => setTimeout(s, ms));

/** How long to wait before a throttled query can run: Shopify says what the query costs, how many points are
 *  left in the bucket and how fast it refills. Without those numbers, back off a little more each time. */
export function throttleWaitMs(cost: GqlCost | undefined, attempt: number): number {
  const st = cost?.throttleStatus;
  if (!st?.restoreRate || st.currentlyAvailable == null) return Math.min(30_000, 2000 * (attempt + 1));
  const need = Math.min(cost?.requestedQueryCost ?? 100, st.maximumAvailable ?? Infinity);
  return Math.min(60_000, Math.ceil((Math.max(0, need - st.currentlyAvailable) / st.restoreRate) * 1000) + 1000 * (attempt + 1));
}

type GqlError = { message: string; extensions?: { code?: string; retryAfterSeconds?: number } };
/** Report queries (ShopifyQL) have an allowance of their own that starts again each minute. When it is used up, the error
 *  itself says how long to wait; the general throttle status next to it still shows plenty left. */
export function throttledWaitMs(errors: GqlError[], cost: GqlCost | undefined, attempt: number): number {
  const after = Math.max(0, ...errors.map((e) => Number(e.extensions?.retryAfterSeconds) || 0));
  return after > 0 ? Math.min(120, after) * 1000 + 500 * attempt : throttleWaitMs(cost, attempt);
}

/** `patient: false`: when Shopify says to slow down, stop at once (SlowDown) instead of waiting for a turn. */
export class SlowDown extends Error {}
export async function shopifyGql<T>(query: string, variables: Record<string, unknown> = {}, opts: { patient?: boolean } = {}): Promise<T> {
  // Several jobs share one rate-limit bucket (the order re-read, live polling, the hourly checks), so a query
  // can be throttled many times in a row while a big job runs; wait as long as Shopify says, up to ~5 minutes.
  for (let attempt = 0; attempt < 10; attempt++) {
    const t = await token();
    const r = await fetch(`https://${t.shop}/admin/api/${API_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-shopify-access-token": t.token },
      body: JSON.stringify({ query, variables }),
    });
    if (r.status === 429 && opts.patient === false) throw new SlowDown("Shopify: rate limited");
    if (r.status === 429 || r.status >= 500) {
      const ra = Number(r.headers.get("retry-after"));
      await sleep(ra > 0 ? Math.min(60, ra) * 1000 : Math.min(30_000, 1000 * 2 ** attempt));
      continue;
    }
    const j = (await r.json()) as { data?: T; errors?: GqlError[]; extensions?: { cost?: GqlCost } };
    if (opts.patient === false && j.errors?.some((e) => e.extensions?.code === "THROTTLED" || /rate limited/i.test(e.message))) throw new SlowDown("Shopify: rate limited");
    if (j.errors?.some((e) => e.extensions?.code === "THROTTLED")) { await sleep(throttledWaitMs(j.errors, j.extensions?.cost, attempt)); continue; }
    if (j.errors?.length) throw new Error(`Shopify: ${j.errors.map((e) => e.message).join("; ")}`);
    return j.data as T;
  }
  throw new Error("Shopify: too many retries");
}

export function hashEmail(e?: string | null): string | null {
  if (!e) return null;
  return createHash("sha256").update(e.trim().toLowerCase()).digest("hex");
}

const money = (s?: { shopMoney?: { amount?: string } } | null) => Number(s?.shopMoney?.amount ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (gid?: string | null) => (gid ? gid.split("/").pop()! : null);

/** A discount on an order: its name (automatic discount title or code) and whether it applies to shipping. */
const DISCOUNT_APP_FIELDS = `index targetType ... on DiscountCodeApplication { code } ... on AutomaticDiscountApplication { title } ... on ManualDiscountApplication { title } ... on ScriptDiscountApplication { title }`;
type DiscountApp = { index?: number | null; targetType?: string | null; code?: string | null; title?: string | null };
const discountName = (a: DiscountApp | undefined) => (a?.code || a?.title || "").trim() || "Discount";

export const ORDER_MAP_VERSION = 5; // 5: payments (paid, refunded, pending, current total) and the order email
/** One sales agreement of an order: the order itself, an edit or a refund, with the sales lines Shopify's reports are built from. */
const AGREEMENT_FIELDS = (sales: number) => `pageInfo { hasNextPage endCursor } nodes { id happenedAt reason
    sales(first: ${sales}) { pageInfo { hasNextPage } nodes { id actionType lineType quantity ... on ProductSale { lineItem { id } }
      totalAmount { shopMoney { amount } } totalDiscountAmountBeforeTaxes { shopMoney { amount } } totalTaxAmount { shopMoney { amount } } } } }`;
export const ORDER_FIELDS = `
  id legacyResourceId name createdAt processedAt updatedAt cancelledAt test sourceName tags discountCodes taxesIncluded
  displayFinancialStatus displayFulfillmentStatus email
  attribution { handle displayName }
  customer { legacyResourceId createdAt numberOfOrders }
  customAttributes { key value }
  cartToken
  customerJourneySummary { ready customerOrderIndex daysToConversion momentsCount { count }
    firstVisit { landingPage referrerUrl occurredAt utmParameters { source medium campaign content term } }
    lastVisit { landingPage referrerUrl occurredAt utmParameters { source medium campaign content term } } }
  shippingAddress { countryCodeV2 provinceCode }
  totalDiscountsSet { shopMoney { amount } }
  totalShippingPriceSet { shopMoney { amount } }
  totalTaxSet { shopMoney { amount } }
  totalPriceSet { shopMoney { amount } }
  totalReceivedSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } } currentTotalPriceSet { shopMoney { amount } }
  transactions(first: 20) { gateway kind status amountSet { shopMoney { amount } } fees { amount { amount } } }
  refunds(first: 20) { id createdAt totalRefundedSet { shopMoney { amount } }
    refundLineItems(first: 50) { nodes { quantity restockType lineItem { id } subtotalSet { shopMoney { amount } } } } }
  discountApplications(first: 20) { nodes { ${DISCOUNT_APP_FIELDS} } }
  lineItems(first: 100) { nodes { id sku title variantTitle quantity currentQuantity isGiftCard customAttributes { key value }
    originalUnitPriceSet { shopMoney { amount } } totalDiscountSet { shopMoney { amount } }
    discountAllocations { allocatedAmountSet { shopMoney { amount } } discountApplication { index } }
    product { legacyResourceId } variant { legacyResourceId compareAtPrice } } }
  agreements(first: 20) { ${AGREEMENT_FIELDS(100)} }
`;

type MoneySet = { shopMoney?: { amount?: string } } | null;
type Visit = { landingPage?: string | null; referrerUrl?: string | null; occurredAt?: string | null; utmParameters?: { source?: string | null; medium?: string | null; campaign?: string | null; content?: string | null; term?: string | null } | null } | null;
export type ShopifySale = { id?: string; lineItem?: { id: string } | null; actionType: string; lineType: string; quantity: number | null; totalAmount: MoneySet; totalDiscountAmountBeforeTaxes: MoneySet; totalTaxAmount: MoneySet };
export type ShopifyAgreement = { id: string; happenedAt: string; reason: string; sales: { pageInfo?: { hasNextPage: boolean }; nodes: ShopifySale[] } };
export type ShopifyOrder = {
  id: string; legacyResourceId: string; name: string; createdAt: string; processedAt: string; cancelledAt: string | null;
  test: boolean; sourceName: string | null; tags: string[]; discountCodes: string[]; taxesIncluded?: boolean;
  agreements?: { pageInfo?: { hasNextPage: boolean; endCursor?: string | null }; nodes: ShopifyAgreement[] } | null;
  displayFinancialStatus: string | null; displayFulfillmentStatus: string | null; email?: string | null;
  attribution?: { handle: string; displayName: string } | null;
  customer?: { legacyResourceId: string; createdAt: string; numberOfOrders: string } | null;
  customAttributes: { key: string; value: string | null }[];
  cartToken?: string | null;
  customerJourneySummary?: { ready?: boolean | null; customerOrderIndex?: number | null; daysToConversion?: number | null; momentsCount?: { count?: number | null } | null; firstVisit?: Visit; lastVisit?: Visit } | null;
  shippingAddress?: { countryCodeV2?: string | null; provinceCode?: string | null } | null;
  totalDiscountsSet: MoneySet; totalShippingPriceSet: MoneySet; totalTaxSet: MoneySet; totalPriceSet: MoneySet;
  totalReceivedSet?: MoneySet; totalRefundedSet?: MoneySet; currentTotalPriceSet?: MoneySet;
  transactions: { gateway: string; kind: string; status: string; amountSet?: MoneySet; fees: { amount: { amount: string } }[] }[];
  refunds: { id: string; createdAt: string; totalRefundedSet: MoneySet; refundLineItems: { nodes: { quantity: number; restockType: string; lineItem?: { id: string } | null; subtotalSet: MoneySet }[] } }[];
  lineItems: { nodes: { id: string; sku: string | null; title: string; variantTitle: string | null; quantity: number; currentQuantity?: number | null; isGiftCard?: boolean; customAttributes?: { key: string; value: string | null }[]; originalUnitPriceSet: MoneySet; totalDiscountSet: MoneySet; discountAllocations?: { allocatedAmountSet: MoneySet; discountApplication?: { index: number } | null }[]; product?: { legacyResourceId: string } | null; variant?: { legacyResourceId: string; compareAtPrice?: string | null } | null }[] };
  discountApplications?: { nodes: DiscountApp[] } | null;
};

/**
 * Faire writes its fees onto each order it sends to Shopify, as order attributes:
 *   "Faire commission": "-$23.50 (15.0% + $10.00 new customer fee)"
 *   "Faire payment processing fee": "-$2.46 (2.4% + $0.30)"
 * Returns the two amounts (positive dollars), or null where the order doesn't carry them.
 */
export function faireFees(attrs: { key: string; value: string | null }[]): { commission: number | null; processing: number | null } {
  const amount = (key: string) => {
    const v = attrs.find((a) => a.key.trim().toLowerCase() === key)?.value;
    const m = v?.match(/\$\s*([\d,]+(?:\.\d+)?)/);
    return m ? r2(Number(m[1].replace(/,/g, ""))) : null;
  };
  return { commission: amount("faire commission"), processing: amount("faire payment processing fee") };
}

/** The pixel writes this cart attribute; it rides onto the order. */
export const VISITOR_ATTR = "_sa_vid";

export type LedgerEntry = {
  id: string; happenedAt: Date; kind: "order" | "edit" | "refund" | "other";
  gross: number; discounts: number; returns: number; shipping: number; taxes: number; other: number; giftCards: number; units: number; counted: boolean;
};

const KIND: Record<string, LedgerEntry["kind"]> = { ORDER: "order", ORDER_EDIT: "edit", REFUND: "refund", RETURN: "refund" };

/**
 * Shopify's sales agreements -> ledger rows, with Shopify's own report definitions (checked order by order
 * against its sales reports): a sale's totalAmount is after discounts and after tax, so
 *   net = totalAmount - tax, gross sales = net + discount, discounts = the discount;
 *   returns = returned products at what was paid for them, plus refund adjustments (a refund with no item);
 *   shipping = shipping charged less shipping refunded; gift cards are money owed, not a sale; tips are not sales.
 * Sums are kept in cents so thousands of lines never drift by a cent.
 */
export function mapAgreements(agreements: ShopifyAgreement[]): LedgerEntry[] {
  const cents = (s: MoneySet) => Math.round(money(s) * 100);
  return agreements.map((a) => {
    let gross = 0, discounts = 0, returns = 0, shipping = 0, taxes = 0, other = 0, giftCards = 0, units = 0, products = 0;
    for (const s of a.sales.nodes) {
      const tax = cents(s.totalTaxAmount), net = cents(s.totalAmount) - tax, disc = cents(s.totalDiscountAmountBeforeTaxes);
      if (s.lineType === "GIFT_CARD") { giftCards += net; continue; }
      if (s.lineType === "PRODUCT") {
        if (s.actionType === "RETURN") returns -= net;
        else {
          gross += net + disc; discounts += disc; units += s.quantity ?? 0;
          // A second ORDER agreement with a product line of no quantity and no money (seen on Facebook & Instagram
          // orders) is not another order in Shopify's order count.
          if ((s.quantity ?? 0) !== 0 || net + disc !== 0) products++;
        }
      } else if (s.lineType === "ADJUSTMENT") returns -= net;
      else if (s.lineType === "SHIPPING") shipping += net;
      else if (s.lineType === "DUTY" || s.lineType === "FEE" || s.lineType === "ADDITIONAL_FEE") other += net;
      else continue; // tips and line types we don't know are not sales
      taxes += tax;
    }
    const kind = KIND[a.reason] ?? "other";
    return {
      id: num(a.id)!, happenedAt: new Date(a.happenedAt), kind,
      gross: gross / 100, discounts: discounts / 100, returns: returns / 100, shipping: shipping / 100, taxes: taxes / 100, other: other / 100, giftCards: giftCards / 100,
      units, counted: kind === "order" && products > 0,
    };
  });
}

export type SaleLineRow = { id: string; lineId: string; happenedAt: Date; kind: LedgerEntry["kind"]; quantity: number; gross: number; discounts: number; returns: number };

/** The product lines of each agreement, by order line: Shopify's per-product sales (same rules as mapAgreements). */
export function mapSaleLines(agreements: ShopifyAgreement[]): SaleLineRow[] {
  const cents = (s: MoneySet) => Math.round(money(s) * 100);
  const out: SaleLineRow[] = [];
  for (const a of agreements) {
    a.sales.nodes.forEach((s, i) => {
      if (s.lineType !== "PRODUCT" || !s.lineItem?.id) return;
      const net = cents(s.totalAmount) - cents(s.totalTaxAmount), disc = cents(s.totalDiscountAmountBeforeTaxes);
      const ret = s.actionType === "RETURN";
      out.push({
        id: s.id ? num(s.id)! : `${num(a.id)}-${i}`, lineId: num(s.lineItem.id)!, happenedAt: new Date(a.happenedAt), kind: KIND[a.reason] ?? "other",
        quantity: s.quantity ?? 0, gross: ret ? 0 : (net + disc) / 100, discounts: ret ? 0 : disc / 100, returns: ret ? -net / 100 : 0,
      });
    });
  }
  return out;
}

/** Shopify order -> our row. Pure; tested with a real order shape. */
/**
 * Money as Shopify's payments record it: received (captures and sales), refunded (refunds paid out),
 * refunds still pending (a refund Shopify has recorded but the money has not gone back yet) and the current total.
 */
export function orderPayments(o: Pick<ShopifyOrder, "totalReceivedSet" | "totalRefundedSet" | "currentTotalPriceSet" | "transactions">) {
  if (!o.totalReceivedSet) return { paidAmount: null, refundedAmount: null, refundPending: null, currentTotal: null };
  const pending = o.transactions.filter((t) => t.kind === "REFUND" && t.status === "PENDING").reduce((a, t) => a + money(t.amountSet), 0);
  return { paidAmount: money(o.totalReceivedSet), refundedAmount: money(o.totalRefundedSet), refundPending: r2(pending), currentTotal: money(o.currentTotalPriceSet) };
}

export function mapOrder(o: ShopifyOrder) {
  // Gift cards are not product sales (Shopify's sales reports leave them out), so they are not order lines here.
  // Units refunded without going back to stock (NO_RESTOCK) per line: they left the warehouse, so they keep their cost.
  const keptOut = new Map<string, number>();
  for (const r of o.refunds) for (const n of r.refundLineItems.nodes) {
    if (n.restockType === "NO_RESTOCK" && n.lineItem?.id) keptOut.set(n.lineItem.id, (keptOut.get(n.lineItem.id) ?? 0) + n.quantity);
  }
  const apps = o.discountApplications?.nodes ?? [];
  const freshRead = Date.now() - new Date(o.processedAt).getTime() < COMPARE_AT_FRESH_MS;
  const lines = o.lineItems.nodes.filter((l) => !l.isGiftCard).map((l) => ({
    id: num(l.id)!, sku: l.sku, title: l.title, variant: l.variantTitle, quantity: l.quantity,
    // Units that carry a product cost: what is still on the order (Shopify's currentQuantity, after items removed by
    // a refund or an edit) plus units refunded without restocking. A unit refunded before it shipped, or
    // returned to stock, never cost anything; this is how Inventory Hub counts it too.
    costQuantity: l.currentQuantity == null ? l.quantity : Math.max(0, Math.min(l.quantity, l.currentQuantity + (keptOut.get(l.id) ?? 0))),
    price: money(l.originalUnitPriceSet),
    // Allocations include order-level codes (e.g. BFCM26); totalDiscountSet alone misses them.
    discount: l.discountAllocations?.length ? r2(l.discountAllocations.reduce((a, d) => a + money(d.allocatedAmountSet), 0)) : money(l.totalDiscountSet),
    productId: l.product?.legacyResourceId ?? null, variantId: l.variant?.legacyResourceId ?? null,
    ...linePromos(l, apps),
    parts: bundleParts(l.customAttributes),
    // Shopify keeps no "compare at" price on the order, only on the product now: it tells what the price was when the
    // order was placed only if read soon after. Older orders get none (the first read's value is kept, see writeOrder).
    compareAt: freshRead && l.variant?.compareAtPrice != null && Number(l.variant.compareAtPrice) > 0 ? r2(Number(l.variant.compareAtPrice)) : null,
  }));
  let sales = mapAgreements(o.agreements?.nodes ?? []);
  let saleLines = mapSaleLines(o.agreements?.nodes ?? []);
  let grossSales: number, lineDiscounts: number, returns: number, shippingCharged: number, taxes: number, other = 0;
  if (sales.length) {
    // The order's own totals are the sums of its ledger, so order lists and the dated sales cards always agree.
    const sum = (f: (e: LedgerEntry) => number) => r2(sales.reduce((a, e) => a + f(e), 0));
    grossSales = sum((e) => e.gross); lineDiscounts = sum((e) => e.discounts); returns = sum((e) => e.returns);
    shippingCharged = sum((e) => e.shipping); taxes = sum((e) => e.taxes); other = sum((e) => e.other);
  } else {
    // No agreements on the order (not expected): work the figures out from its lines and refunds.
    grossSales = r2(lines.reduce((a, l) => a + l.price * l.quantity, 0));
    lineDiscounts = r2(lines.reduce((a, l) => a + l.discount, 0));
    const allDiscounts = r2(o.lineItems.nodes.reduce((a, l) => a + (l.discountAllocations?.length ? l.discountAllocations.reduce((b, d) => b + money(d.allocatedAmountSet), 0) : money(l.totalDiscountSet)), 0));
    const shippingDiscount = Math.max(0, r2(money(o.totalDiscountsSet) - allDiscounts)); // free-shipping codes
    shippingCharged = Math.max(0, r2(money(o.totalShippingPriceSet) - shippingDiscount));
    taxes = money(o.totalTaxSet);
    if (o.taxesIncluded) grossSales = r2(grossSales - taxes); // prices that include tax: the tax is not a sale
    const refunds = o.refunds.map((r) => ({ r, value: r2(r.refundLineItems.nodes.reduce((b, n) => b + money(n.subtotalSet), 0)) }));
    returns = r2(refunds.reduce((a, x) => a + x.value, 0));
    const zero = { gross: 0, discounts: 0, returns: 0, shipping: 0, taxes: 0, other: 0, giftCards: 0, units: 0, counted: false };
    sales = [
      { ...zero, id: `calc-o-${o.legacyResourceId}`, happenedAt: new Date(o.processedAt), kind: "order", gross: grossSales, discounts: lineDiscounts, shipping: shippingCharged, taxes, units: lines.reduce((a, l) => a + l.quantity, 0), counted: lines.length > 0 },
      ...refunds.filter((x) => x.value).map((x) => ({ ...zero, id: `calc-r-${num(x.r.id)}`, happenedAt: new Date(x.r.createdAt), kind: "refund" as const, returns: x.value })),
    ];
    saleLines = lines.map((l) => ({ id: `calc-${l.id}`, lineId: l.id, happenedAt: new Date(o.processedAt), kind: "order" as const, quantity: l.quantity, gross: r2(l.price * l.quantity), discounts: l.discount, returns: 0 }));
  }
  const netSales = r2(grossSales - lineDiscounts - returns);
  const ok = o.transactions.filter((t) => t.status === "SUCCESS" && (t.kind === "SALE" || t.kind === "CAPTURE"));
  const fees = ok.flatMap((t) => t.fees.map((f) => Number(f.amount.amount)));
  const channelName = o.attribution?.displayName || (o.sourceName === "web" ? "Online Store" : o.sourceName === "shopify_draft_order" ? "Draft Orders" : o.sourceName || "Unknown");
  const visitorId = o.customAttributes.find((a) => a.key === VISITOR_ATTR)?.value ?? null;
  const faire = faireFees(o.customAttributes);
  // Shopify works out the visit record and which order this is for the customer a little after a new order.
  // Until it is ready nothing is stored as if it were the answer: visits stay empty (NULL), which the live
  // "order-journeys" task fills in minutes later, and the order's position comes from our own count (upsertOrder).
  const j = o.customerJourneySummary;
  const pending = journeyPending(o, visitorId);
  const idx = pending ? null : j?.customerOrderIndex ?? null;
  return {
    order: {
      id: o.legacyResourceId, name: o.name,
      createdAt: new Date(o.createdAt), processedAt: new Date(o.processedAt),
      cancelledAt: o.cancelledAt ? new Date(o.cancelledAt) : null, test: o.test,
      channelKey: salesChannelKey(channelName), channelName, sourceName: o.sourceName,
      financialStatus: o.displayFinancialStatus, fulfillmentStatus: o.displayFulfillmentStatus,
      customerId: o.customer?.legacyResourceId ?? null, emailHash: hashEmail(o.email), email: o.email?.trim() || null,
      isFirstOrder: idx != null ? idx === 1 : o.customer ? Number(o.customer.numberOfOrders) <= 1 : true,
      // Shopify fills in the journey summary a little after a new order; until then the customer's order count
      // (which already includes this order) is its position, so a repeat buyer's new order isn't called their first.
      customerOrderIndex: idx ?? (o.customer ? Math.max(1, Number(o.customer.numberOfOrders) || 1) : 1),
      grossSales, discounts: lineDiscounts, returns, netSales, shippingCharged, taxes,
      totalSales: r2(netSales + shippingCharged + taxes + other),
      units: lines.reduce((a, l) => a + l.quantity, 0),
      paymentFees: fees.length ? r2(fees.reduce((a, b) => a + b, 0)) : faire.processing,
      channelFees: faire.commission, channelFeesSource: faire.commission != null ? "faire" : null,
      ...orderPayments(o),
      gateway: ok[0]?.gateway ?? o.transactions[0]?.gateway ?? null,
      discountCodes: o.discountCodes, tags: o.tags, shipPromos: shipPromoNames(o),
      landingSite: pending ? null : j?.firstVisit?.landingPage ?? null,
      referringSite: pending ? null : j?.firstVisit?.referrerUrl ?? null,
      visits: pending ? Prisma.DbNull : ((shopifyVisits(j) ?? { first: null, last: null }) as Prisma.InputJsonValue),
      visitorId, checkoutToken: o.cartToken ?? null,
      country: o.shippingAddress?.countryCodeV2 ?? null, province: o.shippingAddress?.provinceCode ?? null,
    },
    lines, sales, saleLines,
    refunds: o.refunds.map((r) => ({
      id: num(r.id)!, createdAt: new Date(r.createdAt), amount: money(r.totalRefundedSet),
      restocked: r.refundLineItems.nodes.some((n) => n.restockType && n.restockType !== "NO_RESTOCK"),
    })),
    customer: o.customer ? { id: o.customer.legacyResourceId, createdAt: new Date(o.customer.createdAt) } : null,
    journey: pending ? null : j ?? null,
    /** Shopify told us which order this is for the customer (otherwise upsertOrder counts it). */
    indexKnown: idx != null,
  };
}

/** Orders read within this long of being placed take the product's current "compare at" price as theirs. */
const COMPARE_AT_FRESH_MS = 2 * 86_400_000;

type LineDiscounts = { discountAllocations?: { allocatedAmountSet: MoneySet; discountApplication?: { index: number } | null }[] };

/** The discounts on one line, by name, and what each took off, in the order Shopify applied them. */
export function linePromos(l: LineDiscounts, apps: DiscountApp[]): { promos: string[]; promoAmounts: number[] } {
  const by = new Map<string, number>();
  for (const d of l.discountAllocations ?? []) {
    const amount = money(d.allocatedAmountSet);
    if (!(amount > 0) || d.discountApplication == null) continue;
    const at = d.discountApplication.index;
    const name = discountName(apps.find((a) => a.index === at) ?? apps[at]);
    by.set(name, r2((by.get(name) ?? 0) + amount));
  }
  return { promos: [...by.keys()], promoAmounts: [...by.values()] };
}

/** Discounts on shipping only (free shipping), by name. */
export function shipPromoNames(o: Pick<ShopifyOrder, "discountApplications">): string[] {
  const out: string[] = [];
  for (const a of o.discountApplications?.nodes ?? []) if (a.targetType === "SHIPPING_LINE") { const n = discountName(a); if (!out.includes(n)) out.push(n); }
  return out;
}

const JOURNEY_WAIT_MS = 3 * 86_400_000;
/** A website order whose visit record Shopify has not finished yet (and is still young enough to get one). */
export function journeyPending(o: { processedAt: string; sourceName?: string | null; customerJourneySummary?: { ready?: boolean | null } | null }, visitorId: string | null): boolean {
  const web = o.sourceName === "web" || !!visitorId;
  return web && (!o.customerJourneySummary || o.customerJourneySummary.ready === false) && Date.now() - new Date(o.processedAt).getTime() < JOURNEY_WAIT_MS;
}

export type ShopifyVisit = { at: string; url: string | null; ref: string | null; utm: Record<string, string> | null };
/** n = visits Shopify counted before the order (momentsCount); days = Shopify's daysToConversion (same day = 1). */
export type ShopifyVisits = { first: ShopifyVisit | null; last: ShopifyVisit | null; n?: number | null; days?: number | null };

/** Shopify's first and last visit before an order, kept small (no HTML, only set UTM tags). */
export function shopifyVisits(j: ShopifyOrder["customerJourneySummary"]): ShopifyVisits | null {
  const one = (v: Visit): ShopifyVisit | null => {
    if (!v?.occurredAt) return null;
    const utm = Object.fromEntries(Object.entries(v.utmParameters ?? {}).filter(([, x]) => typeof x === "string" && x)) as Record<string, string>;
    return { at: v.occurredAt, url: v.landingPage ?? null, ref: v.referrerUrl ?? null, utm: Object.keys(utm).length ? utm : null };
  };
  const first = one(j?.firstVisit ?? null), last = one(j?.lastVisit ?? null);
  return first || last ? { first, last, n: j?.momentsCount?.count ?? null, days: j?.daysToConversion ?? null } : null;
}

/**
 * Orders stored before Shopify's visits were kept: read just their visit record from Shopify,
 * newest first, in pages of 25, until done or out of time. Orders Shopify has no visits for
 * (marketplaces, drafts) get an empty record so they are not asked for again.
 */
export async function fillOrderVisits(opts: { days: number; budgetMs?: number; countsBudgetMs?: number; firstOnly?: boolean; onFilled?: (ids: string[]) => Promise<unknown> }) {
  const stop = Date.now() + (opts.budgetMs ?? 8 * 60_000);
  const since = new Date(Date.now() - opts.days * 86_400_000);
  let filled = 0;
  const notReady: string[] = []; // Shopify is still working on these; asked again next time
  while (Date.now() < stop) {
    const todo = await prisma.order.findMany({
      where: { processedAt: { gte: since }, visits: { equals: Prisma.AnyNull }, ...(notReady.length ? { id: { notIn: notReady } } : {}), ...(opts.firstOnly ? { isFirstOrder: true } : {}), OR: [{ sourceName: "web" }, { landingSite: { not: null } }, { visitorId: { not: null } }] },
      select: { id: true, processedAt: true, sourceName: true, visitorId: true, customerId: true }, orderBy: { processedAt: "desc" }, take: 25,
    });
    if (!todo.length) break;
    const d = await shopifyGql<{ nodes: ({ legacyResourceId: string; customerJourneySummary: ShopifyOrder["customerJourneySummary"] } | null)[] }>(
      `query($ids:[ID!]!){ nodes(ids:$ids){ ... on Order { legacyResourceId customerJourneySummary { ready customerOrderIndex daysToConversion momentsCount { count }
        firstVisit { landingPage referrerUrl occurredAt utmParameters { source medium campaign content term } }
        lastVisit { landingPage referrerUrl occurredAt utmParameters { source medium campaign content term } } } } } }`,
      { ids: todo.map((o) => `gid://shopify/Order/${o.id}`) });
    const got = new Map(d.nodes.filter(Boolean).map((n) => [n!.legacyResourceId, n!.customerJourneySummary]));
    const done: string[] = [];
    for (const o of todo) {
      const j = got.get(o.id) ?? null;
      if (journeyPending({ processedAt: o.processedAt.toISOString(), sourceName: o.sourceName, customerJourneySummary: j }, o.visitorId)) { notReady.push(o.id); continue; }
      const v = shopifyVisits(j) ?? { first: null, last: null };
      const data: Prisma.OrderUpdateInput = { visits: v };
      if (j?.firstVisit?.landingPage) data.landingSite = j.firstVisit.landingPage;
      if (j?.firstVisit?.referrerUrl) data.referringSite = j.firstVisit.referrerUrl;
      if (j?.customerOrderIndex != null && o.customerId) { data.customerOrderIndex = j.customerOrderIndex; data.isFirstOrder = j.customerOrderIndex === 1; }
      await prisma.order.update({ where: { id: o.id }, data });
      done.push(o.id);
      filled++;
    }
    if (done.length && opts.onFilled) await opts.onFilled(done);
  }
  // Visit records stored before the visit count was kept: add Shopify's count (one-time catch-up).
  const stopCounts = Math.min(stop, Date.now() + (opts.countsBudgetMs ?? 2 * 60_000));
  while (Date.now() < stopCounts) {
    const todo = await prisma.$queryRaw<{ id: string; visits: ShopifyVisits }[]>`
      SELECT id, visits FROM "Order" WHERE "processedAt" >= ${since} AND visits IS NOT NULL AND visits->'first' <> 'null'::jsonb AND visits->'n' IS NULL
       ORDER BY "processedAt" DESC LIMIT 50`;
    if (!todo.length) break;
    const d = await shopifyGql<{ nodes: ({ legacyResourceId: string; customerJourneySummary: ShopifyOrder["customerJourneySummary"] } | null)[] }>(
      `query($ids:[ID!]!){ nodes(ids:$ids){ ... on Order { legacyResourceId customerJourneySummary { daysToConversion momentsCount { count } } } } }`,
      { ids: todo.map((o) => `gid://shopify/Order/${o.id}`) });
    const got = new Map(d.nodes.filter(Boolean).map((x) => [x!.legacyResourceId, x!.customerJourneySummary]));
    for (const o of todo) {
      const j = got.get(o.id);
      await prisma.order.update({ where: { id: o.id }, data: { visits: { ...o.visits, n: j?.momentsCount?.count ?? null, days: j?.daysToConversion ?? null } } });
      filled++;
    }
  }
  return filled;
}

/**
 * Faire orders stored before their fees were read: read just their attributes from Shopify, 100 at a time,
 * oldest first, and keep the commission and processing fee. The place is saved (Setting faire_fees_cursor),
 * so it runs once over the history and then stops; new orders get their fees when they are stored.
 */
export async function fillFaireFees(opts: { budgetMs?: number } = {}) {
  const stop = Date.now() + (opts.budgetMs ?? 5 * 60_000);
  const key = "faire_fees_cursor";
  const cur = await prisma.setting.findUnique({ where: { key } });
  if (cur?.value === "done") return { faireFees: "done" };
  let after = typeof cur?.value === "string" ? cur.value : "";
  let read = 0, found = 0;
  while (Date.now() < stop) {
    const todo = await prisma.order.findMany({ where: { channelKey: "faire", id: { gt: after } }, select: { id: true }, orderBy: { id: "asc" }, take: 100 });
    if (!todo.length) { await prisma.setting.upsert({ where: { key }, create: { key, value: "done" }, update: { value: "done" } }); return { faireFees: "done", read, found }; }
    const d = await shopifyGql<{ nodes: ({ legacyResourceId: string; customAttributes: { key: string; value: string | null }[] } | null)[] }>(
      `query($ids:[ID!]!){ nodes(ids:$ids){ ... on Order { legacyResourceId customAttributes { key value } } } }`,
      { ids: todo.map((o) => `gid://shopify/Order/${o.id}`) });
    for (const n of d.nodes) {
      if (!n) continue;
      const f = faireFees(n.customAttributes);
      if (f.commission == null && f.processing == null) continue;
      const data: Prisma.OrderUpdateInput = {};
      if (f.commission != null) { data.channelFees = f.commission; data.channelFeesSource = "faire"; }
      if (f.processing != null) data.paymentFees = f.processing;
      await prisma.order.update({ where: { id: n.legacyResourceId }, data });
      found++;
    }
    read += todo.length;
    after = todo[todo.length - 1].id;
    await prisma.setting.upsert({ where: { key }, create: { key, value: after }, update: { value: after } });
  }
  return { faireFees: "in progress", read, found };
}

/**
 * Orders stored before discount names and amounts were kept: read just their discounts from Shopify, a few orders at a
 * time, newest first, and store each line's discounts and the order's shipping discounts. The place is saved
 * (Setting order_promo_amounts_cursor), so it runs once over the history and then stops; new orders get theirs when stored.
 */
export async function fillOrderPromos(opts: { budgetMs?: number } = {}) {
  const stop = Date.now() + (opts.budgetMs ?? 5 * 60_000);
  const key = "order_promo_amounts_cursor";
  const cur = (await prisma.setting.findUnique({ where: { key } }))?.value as { at: string; id: string } | "done" | undefined;
  if (cur === "done") return { orderPromos: "done" };
  let at = cur?.at ? new Date(cur.at) : new Date(Date.now() + 86_400_000), lastId = cur?.id ?? "";
  let read = 0;
  type Node = { legacyResourceId: string; processedAt: string; discountApplications: { nodes: DiscountApp[] };
    lineItems: { pageInfo: { hasNextPage: boolean }; nodes: { id: string; isGiftCard?: boolean; discountAllocations: { allocatedAmountSet: MoneySet; discountApplication?: { index: number } | null }[]; variant?: { compareAtPrice?: string | null } | null }[] } };
  while (Date.now() < stop) {
    const todo = await prisma.$queryRaw<{ id: string; processedAt: Date }[]>`
      SELECT id, "processedAt" FROM "Order" WHERE ("processedAt", id) < (${at}, ${lastId || "~"}) ORDER BY "processedAt" DESC, id DESC LIMIT 8`;
    if (!todo.length) { await prisma.setting.upsert({ where: { key }, create: { key, value: "done" }, update: { value: "done" } }); return { orderPromos: "done", read }; }
    const d = await shopifyGql<{ nodes: (Node | null)[] }>(
      `query($ids:[ID!]!){ nodes(ids:$ids){ ... on Order { legacyResourceId processedAt discountApplications(first: 20) { nodes { ${DISCOUNT_APP_FIELDS} } }
        lineItems(first: 40) { pageInfo { hasNextPage } nodes { id isGiftCard discountAllocations { allocatedAmountSet { shopMoney { amount } } discountApplication { index } } variant { compareAtPrice } } } } } }`,
      { ids: todo.map((o) => `gid://shopify/Order/${o.id}`) });
    for (const n of d.nodes) {
      if (!n) continue;
      // More lines than one page: read the whole order the usual way.
      if (n.lineItems.pageInfo.hasNextPage) { await syncOrderById(n.legacyResourceId); continue; }
      const apps = n.discountApplications.nodes;
      const fresh = Date.now() - new Date(n.processedAt).getTime() < COMPARE_AT_FRESH_MS;
      await prisma.$transaction([
        prisma.order.update({ where: { id: n.legacyResourceId }, data: { shipPromos: shipPromoNames(n) } }),
        ...n.lineItems.nodes.filter((l) => !l.isGiftCard).map((l) => {
          const ca = l.variant?.compareAtPrice != null && Number(l.variant.compareAtPrice) > 0 ? r2(Number(l.variant.compareAtPrice)) : null;
          return prisma.orderLine.updateMany({ where: { id: num(l.id)!, orderId: n.legacyResourceId }, data: { ...linePromos(l, apps), ...(fresh && ca != null ? { compareAt: ca } : {}) } });
        }),
      ]);
    }
    read += todo.length;
    const last = todo[todo.length - 1];
    at = last.processedAt; lastId = last.id;
    const value = { at: at.toISOString(), id: lastId };
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
  return { orderPromos: "in progress", read, upTo: at.toISOString() };
}

/** An order with more agreements or sales lines than one page holds (very rare): read them all. */
async function completeAgreements(o: ShopifyOrder) {
  const a = o.agreements;
  if (!a || !(a.pageInfo?.hasNextPage || a.nodes.some((n) => n.sales.pageInfo?.hasNextPage))) return;
  const all: ShopifyAgreement[] = [];
  let after: string | null = null;
  for (let page = 0; page < 40; page++) {
    const d: { order: { agreements: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyAgreement[] } } | null } =
      await shopifyGql(`query($id:ID!,$after:String){ order(id:$id){ agreements(first: 10, after:$after) { ${AGREEMENT_FIELDS(250)} } } }`, { id: o.id, after });
    if (!d.order) return;
    all.push(...d.order.agreements.nodes);
    if (!d.order.agreements.pageInfo.hasNextPage) break;
    after = d.order.agreements.pageInfo.endCursor;
  }
  o.agreements = { nodes: all };
}

export async function upsertOrder(o: ShopifyOrder) {
  await completeAgreements(o);
  const m = mapOrder(o);
  // Shopify has not said yet which order this is for the customer: count the customer's earlier orders
  // ourselves (the same count Shopify gives once it is ready), never assume "first order".
  if (!m.indexKnown && m.order.customerId && !m.order.test) {
    const before = await prisma.order.count({ where: { customerId: m.order.customerId, test: false, id: { not: m.order.id }, processedAt: { lte: m.order.processedAt } } });
    m.order.customerOrderIndex = before + 1;
    m.order.isFirstOrder = before === 0;
  }
  // The webhook, the 2-minute check and the scheduled job can reach the same order at once; the loser retries.
  for (let attempt = 0; ; attempt++) {
    try { await writeOrder(m); break; } catch (e) {
      const code = (e as { code?: string }).code;
      if (attempt >= 2 || !(code === "P2002" || code === "P2034" || code === "P2028")) throw e;
      await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
    }
  }
  return m;
}

async function writeOrder(m: ReturnType<typeof mapOrder>) {
  const { order } = m;
  await prisma.$transaction(async (tx) => {
    if (m.customer) {
      await tx.customer.upsert({ where: { id: m.customer.id }, create: { id: m.customer.id, createdAt: m.customer.createdAt, emailHash: order.emailHash, email: order.email }, update: { emailHash: order.emailHash ?? undefined } });
    }
    await tx.salesChannel.upsert({ where: { key: order.channelKey }, create: { key: order.channelKey, name: order.channelName }, update: {} });
    const data = { ...order };
    // An update never clears the visitor the pixel linked to this order.
    await tx.order.upsert({ where: { id: order.id }, create: data, update: { ...data, visitorId: data.visitorId ?? undefined } });
    // Lines are rewritten on every update; carry each line's unit cost over so an update doesn't blank it.
    // The same for the "compare at" price: the first read's value is the one from when the order was placed.
    const prev = new Map((await tx.orderLine.findMany({ where: { orderId: order.id }, select: { id: true, unitCost: true, compareAt: true } })).map((l) => [l.id, l]));
    await tx.orderLine.deleteMany({ where: { orderId: order.id } });
    if (m.lines.length) await tx.orderLine.createMany({ data: m.lines.map((l) => ({ ...l, orderId: order.id, unitCost: prev.get(l.id)?.unitCost ?? undefined, compareAt: prev.get(l.id)?.compareAt ?? l.compareAt })) });
    await tx.refund.deleteMany({ where: { orderId: order.id } });
    if (m.refunds.length) await tx.refund.createMany({ data: m.refunds.map((r) => ({ ...r, orderId: order.id })) });
    // The ledger rows are Shopify's own, so each read replaces the order's rows (and the stand-in rows from before).
    await tx.saleEntry.deleteMany({ where: { orderId: order.id } });
    if (m.sales.length) await tx.saleEntry.createMany({ data: m.sales.map((e) => ({ ...e, orderId: order.id })), skipDuplicates: true });
    await tx.saleLine.deleteMany({ where: { orderId: order.id } });
    if (m.saleLines.length) await tx.saleLine.createMany({ data: m.saleLines.map((e) => ({ ...e, orderId: order.id })), skipDuplicates: true });
  });
}

/** Read one order by its Shopify id and store it. Returns null when Shopify no longer has it. */
export async function syncOrderById(id: string) {
  const d = await shopifyGql<{ order: ShopifyOrder | null }>(`query($id:ID!){ order(id:$id){ ${ORDER_FIELDS} } }`, { id: `gid://shopify/Order/${id}` });
  return d.order ? upsertOrder(d.order) : null;
}

/**
 * One-time catch-up for OrderLine.costQuantity: re-read the orders where some units may not carry a cost
 * (a refund that restocked or cancelled items, an order edit, a cancelled order) and that were stored before
 * the column existed. Every other order's lines keep NULL, which means all units carry a cost.
 * Resumable: an order is done once its lines have costQuantity.
 */
export async function refreshCostQuantities(opts: { budgetMs?: number } = {}) {
  const end = Date.now() + (opts.budgetMs ?? 10 * 60_000);
  let done = 0;
  for (;;) {
    const ids = (await prisma.$queryRaw<{ id: string }[]>`
      SELECT o.id FROM "Order" o
       WHERE (EXISTS (SELECT 1 FROM "Refund" r WHERE r."orderId" = o.id AND r.restocked)
              OR EXISTS (SELECT 1 FROM "SaleEntry" e WHERE e."orderId" = o.id AND e.kind = 'edit')
              OR o."cancelledAt" IS NOT NULL)
         AND EXISTS (SELECT 1 FROM "OrderLine" l WHERE l."orderId" = o.id AND l."costQuantity" IS NULL)
       ORDER BY o."processedAt" DESC LIMIT 25`).map((r) => r.id);
    if (!ids.length) return { done, left: 0 };
    for (const id of ids) {
      // An error (rate limit, network) stops this run; the next run picks up the same orders.
      const m = await syncOrderById(id);
      // Shopify no longer has the order: mark its lines so the catch-up moves on.
      if (!m) await prisma.$executeRaw`UPDATE "OrderLine" SET "costQuantity" = quantity WHERE "orderId" = ${id} AND "costQuantity" IS NULL`;
      done++;
      if (Date.now() > end) return { done, left: "more" };
    }
  }
}

/** One customer's first/last order, count and spend (the per-order version of rebuildCustomers). */
export async function rebuildCustomer(customerId: string) {
  await prisma.$executeRaw`
    UPDATE "Customer" c SET
      "firstOrderAt" = s.first, "lastOrderAt" = s.last, "ordersCount" = s.n, "totalSpent" = s.spent
    FROM (SELECT MIN("processedAt") first, MAX("processedAt") last, COUNT(*)::int n, COALESCE(SUM("netSales"), 0) spent
            FROM "Order" WHERE "customerId" = ${customerId} AND NOT test AND "cancelledAt" IS NULL) s
    WHERE c.id = ${customerId}
      AND (c."firstOrderAt", c."lastOrderAt", c."ordersCount", c."totalSpent") IS DISTINCT FROM (s.first, s.last, s.n, s.spent)`;
}

/** Pull every order updated since the cursor. Used hourly and for backfill. */
export async function syncOrders(opts: { since?: string; max?: number; onOrder?: (orderId: string, updatedAt: string) => Promise<void> | void; onJourney?: (orderId: string, j: NonNullable<ReturnType<typeof mapOrder>["journey"]>) => Promise<void> } = {}) {
  const status = await prisma.syncStatus.findUnique({ where: { source: "shopify-orders" } });
  // Bump ORDER_MAP_VERSION when mapOrder changes money fields: the scheduled job then re-reads every order once.
  // That re-read keeps its own place (so a run that is cut short picks up where it stopped) and leaves the
  // everyday cursor alone, so new orders keep arriving through the webhooks and the 2-minute check meanwhile.
  const mv = await prisma.setting.findUnique({ where: { key: "orders_map_version" } });
  const remap = mv?.value !== ORDER_MAP_VERSION && !opts.max && !opts.since;
  const place = remap ? ((await prisma.setting.findUnique({ where: { key: "orders_remap" } }))?.value as { v?: number; cursor?: string } | null) : null;
  // A re-read goes newest first, so the figures people look at most (recent days) are right soonest;
  // its place is the oldest update time reached so far.
  const since = remap ? (place?.v === ORDER_MAP_VERSION && place.cursor ? place.cursor : null) : opts.since ?? status?.cursor ?? "2024-01-01T00:00:00Z";
  let after: string | null = null, n = 0, last = since ?? "", oldest = since ?? "9999", size = 50;
  const q = `query($n:Int!,$after:String,$q:String,$rev:Boolean){ orders(first:$n, after:$after, query:$q, sortKey:UPDATED_AT, reverse:$rev){ pageInfo{hasNextPage endCursor} nodes{ updatedAt ${ORDER_FIELDS} } } }`;
  const filter = remap ? (since ? `updated_at:<='${since}'` : null) : `updated_at:>='${since}'`;
  type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: (ShopifyOrder & { updatedAt: string })[] } };
  // Orders set aside by earlier runs get another try first.
  const failed = new Map<string, string>();
  const retried = await retrySetAside();
  try {
    for (;;) {
      let d: Page;
      try { d = await shopifyGql<Page>(q, { n: size, after, q: filter, rev: remap }); } catch (e) {
        // Shopify prices a query by how much it could return; if a page is priced too high, ask for smaller pages.
        if (size > 5 && /cost/i.test((e as Error).message)) { size = Math.max(5, Math.floor(size / 2)); continue; }
        throw e;
      }
      for (const o of d.orders.nodes) {
        // One order that can't be saved must not stop every order after it (the place would never move on):
        // it is set aside and read again on the next runs, and the run carries on.
        let m: Awaited<ReturnType<typeof upsertOrder>>;
        try { m = await upsertOrder(o); } catch (e) {
          failed.set(o.legacyResourceId, String((e as Error).message).slice(0, 200));
          if (failed.size > MAX_SET_ASIDE) throw e; // many at once is not one bad order: stop and keep the place
          console.error(`[orders] set aside ${o.name ?? o.legacyResourceId}: ${(e as Error).message.slice(0, 200)}`);
          if (o.updatedAt > last) last = o.updatedAt; if (o.updatedAt < oldest) oldest = o.updatedAt;
          continue;
        }
        if (m.journey && opts.onJourney) await opts.onJourney(m.order.id, m.journey);
        if (opts.onOrder) await opts.onOrder(m.order.id, o.updatedAt);
        n++; if (o.updatedAt > last) last = o.updatedAt; if (o.updatedAt < oldest) oldest = o.updatedAt;
      }
      if (!d.orders.pageInfo.hasNextPage || (opts.max && n >= opts.max)) break;
      after = d.orders.pageInfo.endCursor;
      // Checkpoint during a long history load, so a restart resumes instead of starting over.
      if (remap) { const value = { v: ORDER_MAP_VERSION, cursor: oldest }; await prisma.setting.upsert({ where: { key: "orders_remap" }, create: { key: "orders_remap", value }, update: { value } }); }
      else if (n % 1000 === 0) await prisma.syncStatus.upsert({ where: { source: "shopify-orders" }, create: { source: "shopify-orders", ranAt: new Date(), ok: true, cursor: last, rows: n, message: "loading history" }, update: { ranAt: new Date(), cursor: last, rows: n, message: "loading history" } });
    }
    await saveSetAside(failed, retried);
    if (n) await refreshChannelCounts();
    if (remap) await prisma.setting.upsert({ where: { key: "orders_map_version" }, create: { key: "orders_map_version", value: ORDER_MAP_VERSION }, update: { value: ORDER_MAP_VERSION } });
    // A re-read leaves the everyday place (newest update seen) where it was.
    const cursor = remap ? (status?.cursor ?? last) : last;
    const aside = failed.size ? `${failed.size} order(s) set aside to read again: ${[...failed.values()][0]}` : null;
    await prisma.syncStatus.upsert({ where: { source: "shopify-orders" }, create: { source: "shopify-orders", ranAt: new Date(), ok: true, cursor, rows: n, message: aside }, update: { ranAt: new Date(), ok: true, cursor, rows: n, message: aside } });
  } catch (e) {
    await saveSetAside(failed, retried).catch(() => {});
    await prisma.syncStatus.upsert({ where: { source: "shopify-orders" }, create: { source: "shopify-orders", ranAt: new Date(), ok: false, message: String(e) }, update: { ranAt: new Date(), ok: false, message: String(e) } });
    throw e;
  }
  return n;
}

/** More orders than this failing in one run means something bigger is wrong (database, Shopify): stop without moving on. */
const MAX_SET_ASIDE = 20;
const SET_ASIDE = "orders_set_aside";
export type SetAside = Record<string, { error: string; at: string; tries: number }>;

/** Orders a sync could not save, read again one by one. Returns those still failing, with their tries so far. */
async function retrySetAside(): Promise<SetAside> {
  const prev = ((await prisma.setting.findUnique({ where: { key: SET_ASIDE } }))?.value ?? {}) as SetAside;
  const still: SetAside = {};
  for (const [id, x] of Object.entries(prev)) {
    try { await syncOrderById(id); } catch (e) { still[id] = { error: String((e as Error).message).slice(0, 200), at: new Date().toISOString(), tries: x.tries + 1 }; }
  }
  return still;
}

async function saveSetAside(now: Map<string, string>, still: SetAside) {
  const value: SetAside = { ...still };
  for (const [id, error] of now) value[id] = { error, at: new Date().toISOString(), tries: (value[id]?.tries ?? 0) + 1 };
  await prisma.setting.upsert({ where: { key: SET_ASIDE }, create: { key: SET_ASIDE, value }, update: { value } });
}

export async function refreshChannelCounts() {
  const rows = await prisma.order.groupBy({ by: ["channelKey"], _count: { _all: true }, where: { test: false } });
  for (const r of rows) await prisma.salesChannel.update({ where: { key: r.channelKey }, data: { orderCount: r._count._all } }).catch(() => {});
}

/** Customers: first/last order, count and spend, computed from our orders. Only customers whose figures moved are rewritten. */
export async function rebuildCustomers() {
  await prisma.$executeRawUnsafe(`
    UPDATE "Customer" c SET
      "firstOrderAt" = s.first, "lastOrderAt" = s.last, "ordersCount" = s.n, "totalSpent" = s.spent
    FROM (SELECT "customerId", MIN("processedAt") first, MAX("processedAt") last, COUNT(*)::int n, SUM("netSales") spent
            FROM "Order" WHERE "customerId" IS NOT NULL AND NOT test AND "cancelledAt" IS NULL GROUP BY 1) s
    WHERE c.id = s."customerId"
      AND (c."firstOrderAt", c."lastOrderAt", c."ordersCount", c."totalSpent") IS DISTINCT FROM (s.first, s.last, s.n, s.spent)`);
}

/** All products, or only those changed since a time (stock changes count as a change). */
export async function syncProducts(opts: { since?: string } = {}) {
  let after: string | null = null, n = 0;
  const q = `query($after:String,$q:String){ products(first:100, after:$after, query:$q){ pageInfo{hasNextPage endCursor} nodes{ legacyResourceId title handle productType vendor status createdAt featuredMedia{ preview{ image{ url } } }
    variants(first:100){ nodes{ legacyResourceId sku title price inventoryQuantity } } } } }`;
  for (;;) {
    type P = { legacyResourceId: string; title: string; handle: string; productType: string; vendor: string; status: string; createdAt: string; featuredMedia?: { preview?: { image?: { url?: string } } } | null; variants: { nodes: { legacyResourceId: string; sku: string | null; title: string; price: string; inventoryQuantity: number | null }[] } };
    const d: { products: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: P[] } } = await shopifyGql(q, { after, q: opts.since ? `updated_at:>='${opts.since}'` : null });
    for (const p of d.products.nodes) {
      const data = { title: p.title, handle: p.handle, productType: p.productType, vendor: p.vendor, status: p.status, createdAt: new Date(p.createdAt), imageUrl: p.featuredMedia?.preview?.image?.url ?? null };
      await prisma.product.upsert({ where: { id: p.legacyResourceId }, create: { id: p.legacyResourceId, ...data }, update: data });
      for (const v of p.variants.nodes) {
        const vd = { productId: p.legacyResourceId, sku: v.sku, title: v.title, price: Number(v.price), inventory: v.inventoryQuantity };
        await prisma.variant.upsert({ where: { id: v.legacyResourceId }, create: { id: v.legacyResourceId, ...vd }, update: vd });
      }
      n++;
    }
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  await prisma.syncStatus.upsert({ where: { source: "shopify-products" }, create: { source: "shopify-products", ranAt: new Date(), rows: n }, update: { ranAt: new Date(), ok: true, message: null, ...(opts.since ? {} : { rows: n }) } });
  return n;
}

/** Which template every product and collection page uses (Website > Pages groups pages by it). Rows for pages that are
 *  gone stay, so old visits keep their group. Only changed rows are written. Returns how many changed. */
export async function syncTemplates(): Promise<number> {
  let n = 0;
  const known = new Map((await prisma.storeTemplate.findMany()).map((r) => [`${r.kind}|${r.handle}`, r]));
  for (const kind of ["product", "collection"] as const) {
    const conn = kind === "product" ? "products" : "collections";
    let after: string | null = null;
    for (;;) {
      type N = { handle: string; title: string; templateSuffix: string | null };
      const d: Record<string, { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: N[] }> =
        await shopifyGql(`query($after:String){ ${conn}(first:250, after:$after){ pageInfo{hasNextPage endCursor} nodes{ handle title templateSuffix } } }`, { after });
      for (const x of d[conn].nodes) {
        const handle = x.handle.toLowerCase(), data = { template: x.templateSuffix || null, title: x.title };
        const had = known.get(`${kind}|${handle}`);
        if (had && had.template === data.template && had.title === data.title) continue; // unchanged: no write
        await prisma.storeTemplate.upsert({ where: { kind_handle: { kind, handle } }, create: { kind, handle, ...data }, update: data });
        n++;
      }
      if (!d[conn].pageInfo.hasNextPage) break;
      after = d[conn].pageInfo.endCursor;
    }
  }
  return n;
}

/** Shopify's own daily session counts, to compare with our pixel. */
export async function shopifySessionsByDay(sinceDays = 30): Promise<{ day: string; sessions: number; conversionRate: number }[]> {
  const d = await shopifyGql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Record<string, string>[] } | null } }>(
    `{ shopifyqlQuery(query: "FROM sessions SHOW sessions, conversion_rate TIMESERIES day SINCE -${sinceDays - 1}d UNTIL today") { parseErrors tableData { rows } } }`);
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(d.shopifyqlQuery.parseErrors.join("; "));
  return (d.shopifyqlQuery.tableData?.rows ?? []).map((r) => ({ day: r.day, sessions: Number(r.sessions), conversionRate: Number(r.conversion_rate) }));
}
