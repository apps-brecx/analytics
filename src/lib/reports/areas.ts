// Where every report number and breakdown is read from: one entry per area of the catalog, as SQL pieces. This is the
// only SQL the report engine runs. Breakdown keys hold no bound values, so a key reads the same in SELECT and GROUP BY;
// extra joins are added only when a breakdown in use needs them (c.dims).
import { Prisma } from "@prisma/client";
import { HUMAN } from "../site/common";
import { STORE_TZ, type Range } from "../tz";
import { adWeight, dayWeight, type DayCut } from "../day-cut";
import type { Area } from "./catalog";
import type { ReportSpec } from "./spec";

export type Key = { key: Prisma.Sql; label?: Prisma.Sql };
/** One order's credit tied to the campaign, ad set and ad behind it, exactly as the Ads and channel pages tie it. */
export type Tied = { orderId: string; channel: string; platform: string; campaignId: string | null; adsetId: string | null; adId: string | null; weight: number; revenue: number; profit: number; isNew: boolean };
export type Built = {
  range: Range; b: { gte: Date; lt: Date }; channels: string[]; spec: ReportSpec; cut: DayCut | null;
  /** Breakdowns in use (bottom axis, split, filters). */
  dims: Set<string>;
  tied: { rows: Tied[]; channels: string[] } | null;
};
export type AreaSql = {
  from: (c: Built) => Prisma.Sql;
  where: (c: Built) => Prisma.Sql;
  time: Prisma.Sql; date?: boolean;
  atoms: (c: Built) => Record<string, Prisma.Sql>;
  dims: Record<string, Key>;
};

const { sql, raw, empty } = Prisma;
const k = (key: string, label?: string): Key => ({ key: raw(`(${key})`), ...(label ? { label: raw(label) } : {}) });

// The store time zone goes into the SQL text (not a parameter) so a time bucket reads the same in SELECT and
// GROUP BY; it comes from the server's settings, never from a report, and is checked before use.
export const TZ = /^[A-Za-z0-9_+\-/]+$/.test(STORE_TZ) ? STORE_TZ : "America/New_York";

/** A product's name, with its handle after a \x01 so two products with the same name can be told apart. */
export const PRODUCT_LABEL = sql`COALESCE(MAX(p.title), MAX(l.title)) || COALESCE(E'\x01' || MAX(p.handle), '')`;

/** Values that stand for "nothing here"; labels.ts puts them in words. */
export const NONE = "(none)", NO_VISIT = "(no visit)", UNKNOWN = "(unknown)", HIDDEN = "(hidden)";

// ------------------------------------------------------------------ facts about a visit

/** The website of an address: no "www.", and Facebook's and Instagram's link and phone versions counted as one site. */
const host = (c: string) => `COALESCE(NULLIF(regexp_replace(lower(split_part(split_part(split_part(regexp_replace(${c}, '^[A-Za-z-]+://', ''), '/', 1), '?', 1), ':', 1)), '^(www|m|l|lm|mobile)\\.', ''), ''), '${NONE}')`;
const refPage = (c: string) => `CASE WHEN COALESCE(${c}, '') = '' THEN '${NONE}' ELSE ${host(c)} || rtrim(regexp_replace(regexp_replace(${c}, '^[A-Za-z-]+://[^/?#]*', ''), '[?#].*$', ''), '/') END`;
/** A page's address as Website > Pages names it: no query, no trailing slash, a product opened from a collection is the product. */
const page = (c: string) => `CASE WHEN ${c} IS NULL THEN '${NONE}' WHEN ${c} ~ '^(https?://[^/]+)?/checkouts?(/|$)' THEN '/checkout'
  ELSE COALESCE(NULLIF(lower(rtrim(regexp_replace(regexp_replace(split_part(split_part(${c}, '?', 1), '#', 1), '^https?://[^/]+', ''), '^/collections/[^/]+/products/', '/products/', 'i'), '/')), ''), '/') END`;
/** The kind of page an address is (keys as in site/pages.ts). */
const kind = (c: string) => { const x = page(c); return `CASE WHEN ${c} IS NULL THEN '${NONE}' WHEN ${x} = '/' THEN 'home' WHEN ${x} LIKE '/products/%' THEN 'product' WHEN ${x} LIKE '/collections%' THEN 'collection' WHEN ${x} LIKE '/cart%' THEN 'cart'
  WHEN ${x} = '/checkout' THEN 'checkout' WHEN ${x} LIKE '/search%' THEN 'search' WHEN ${x} ~ '^/blogs/[^/]+/.' THEN 'article' WHEN ${x} LIKE '/blogs/%' THEN 'blog' WHEN ${x} LIKE '/account%' THEN 'account'
  WHEN ${x} ~ '^/pages/.' THEN 'p-' || regexp_replace(split_part(${x}, '/', 3), '[^a-z0-9-]', '', 'g') WHEN ${x} LIKE '/policies/%' THEN 'policies' ELSE 'other' END`; };
const text = (c: string) => `COALESCE(NULLIF(btrim(${c}), ''), '${NONE}')`;
const search = (q: string) => `CASE WHEN ${q}."sessionId" IS NULL THEN '${NONE}' ELSE COALESCE(NULLIF(lower(btrim(${q}.terms->0->>'q')), ''), '${HIDDEN}') END`;
const bands = (c: string, steps: [number, string][], last: string) => `CASE ${steps.map(([n, l]) => `WHEN ${c} < ${n} THEN '${l}'`).join(" ")} ELSE '${last}' END`;
// Orders carry a US state as two letters, visits as its name: names are used for both.
const STATES = `'{"AL":"Alabama","AK":"Alaska","AZ":"Arizona","CO":"Colorado","FL":"Florida","GA":"Georgia","IN":"Indiana","KS":"Kansas","ME":"Maine","MA":"Massachusetts","MN":"Minnesota","NJ":"New Jersey","NC":"North Carolina","ND":"North Dakota","OK":"Oklahoma","PA":"Pennsylvania","SD":"South Dakota","TX":"Texas","WY":"Wyoming","CT":"Connecticut","MO":"Missouri","WV":"West Virginia","IL":"Illinois","NM":"New Mexico","AR":"Arkansas","CA":"California","DE":"Delaware","DC":"District of Columbia","HI":"Hawaii","IA":"Iowa","KY":"Kentucky","MD":"Maryland","MI":"Michigan","MS":"Mississippi","MT":"Montana","NH":"New Hampshire","NY":"New York","OH":"Ohio","OR":"Oregon","TN":"Tennessee","UT":"Utah","VA":"Virginia","WA":"Washington","WI":"Wisconsin","NE":"Nebraska","SC":"South Carolina","ID":"Idaho","NV":"Nevada","VT":"Vermont","LA":"Louisiana","RI":"Rhode Island","PR":"Puerto Rico","GU":"Guam","VI":"U.S. Virgin Islands","AA":"Armed Forces Americas","AE":"Armed Forces Europe","AP":"Armed Forces Pacific"}'::jsonb`;
/** A state by name, or outside the US with its country in front. */
const place = (country: string, region: string) => `CASE WHEN COALESCE(${region}, '') = '' THEN '${UNKNOWN}' WHEN ${country} = 'US' THEN COALESCE(${STATES}->>${region}, ${region}) ELSE COALESCE(${country}, '?') || ': ' || ${region} END`;

const visitDims: Record<string, Key> = {
  trafficSource: k("s.channel"),
  referrer: k(host("s.referrer")), referrerPage: k(refPage("s.referrer")),
  utmSource: k(text("s.source")), utmMedium: k(text("s.medium")), utmCampaign: k(text("s.campaign")), utmContent: k(text("s.content")), utmTerm: k(text("s.term")),
  googleSearch: k(search("vs")),
  device: k("COALESCE(s.device, 'unknown')"), browser: k(`COALESCE(s.browser, '${UNKNOWN}')`), os: k(`COALESCE(s.os, '${UNKNOWN}')`),
  landingPage: k(page(`s."landingPage"`)), landingType: k(kind(`s."landingPage"`)), exitPage: k(page(`s."exitPath"`)),
  country: k("COALESCE(s.country, 'unknown')"), state: k(place("s.country", "s.region")),
  city: k(`CASE WHEN COALESCE(s.city, '') = '' THEN '${UNKNOWN}' ELSE s.city || COALESCE(', ' || s.region, '') || CASE WHEN s.country <> 'US' THEN ', ' || s.country ELSE '' END END`),
  network: k(`COALESCE(NULLIF(s.network, ''), '${UNKNOWN}')`),
  visitorType: k(`CASE WHEN v."firstSeen" >= s."startedAt" - interval '1 minute' THEN 'first' ELSE 'back' END`),
  furthestStep: k(`CASE WHEN s."orderId" IS NOT NULL THEN 10 ELSE GREATEST(1, LEAST(10, s."maxStep")) END::text`),
  pagesViewed: k(bands("s.pageviews", [[2, "1 page"], [3, "2 pages"], [6, "3 to 5 pages"], [11, "6 to 10 pages"], [21, "11 to 20 pages"]], "More than 20 pages")),
  timeOnSite: k(bands(`s."engagedMs"`, [[10_000, "Under 10 seconds"], [30_000, "10 to 30 seconds"], [60_000, "30 to 60 seconds"], [180_000, "1 to 3 minutes"], [600_000, "3 to 10 minutes"]], "Over 10 minutes")),
  consent: k("CASE WHEN s.marketing THEN 'yes' WHEN NOT s.marketing THEN 'no' ELSE 'unknown' END"),
};
const visitJoins = (c: Built) => (c.dims.has("googleSearch") ? sql`LEFT JOIN "VisitSearch" vs ON vs."sessionId" = s.id` : empty);

// ------------------------------------------------------------------ facts about an order

// The visit an order was placed in: our own tracking's visit, else Shopify's record of the last visit before the order,
// else no website visit at all (marketplaces, drafts). Facts only our tracking knows stay "not tracked" for the second.
const SHOP = `jsonb_typeof(o.visits->'last') = 'object'`;
const from = (own: string, shop: string) => `CASE WHEN ov.id IS NOT NULL THEN ${own} WHEN ${SHOP} THEN ${shop} ELSE '${NO_VISIT}' END`;
const own = (x: string) => from(x, `'${UNKNOWN}'`);
const tag = (t: string) => `o.visits->'last'->'utm'->>'${t}'`;
const orderVisitDims: Record<string, Key> = {
  trafficSource: k(own("ov.channel")),
  referrer: k(from(host("ov.referrer"), host("o.visits->'last'->>'ref'"))), referrerPage: k(from(refPage("ov.referrer"), refPage("o.visits->'last'->>'ref'"))),
  utmSource: k(from(text("ov.source"), `COALESCE(NULLIF(lower(btrim(${tag("source")})), ''), ${host("o.visits->'last'->>'ref'")})`)),
  utmMedium: k(from(text("ov.medium"), `lower(${text(tag("medium"))})`)),
  utmCampaign: k(from(text("ov.campaign"), text(tag("campaign")))), utmContent: k(from(text("ov.content"), text(tag("content")))), utmTerm: k(from(text("ov.term"), text(tag("term")))),
  googleSearch: k(own(search("vs"))),
  device: k(own("COALESCE(ov.device, 'unknown')")), browser: k(own(`COALESCE(ov.browser, '${UNKNOWN}')`)), os: k(own(`COALESCE(ov.os, '${UNKNOWN}')`)),
  landingPage: k(from(page(`ov."landingPage"`), page("o.visits->'last'->>'url'"))), landingType: k(from(kind(`ov."landingPage"`), kind("o.visits->'last'->>'url'"))),
};
const FROM_VISIT = Object.keys(orderVisitDims);
const orderJoins = (c: Built) => (FROM_VISIT.some((d) => c.dims.has(d)) ? sql`
  LEFT JOIN (SELECT DISTINCT ON (w."orderId") w.* FROM "WebSession" w WHERE w."orderId" IS NOT NULL ORDER BY w."orderId", w."isBot", w."startedAt" DESC) ov ON ov."orderId" = o.id
  ${c.dims.has("googleSearch") ? sql`LEFT JOIN "VisitSearch" vs ON vs."sessionId" = ov.id` : empty}` : empty);

const joined = (arr: string) => `(SELECT string_agg(DISTINCT x, ' + ' ORDER BY x) FROM unnest(${arr}) x WHERE x <> '')`;
const orderDims: Record<string, Key> = {
  salesChannel: { key: sql`o."channelKey"`, label: sql`MAX(o."channelName")` },
  customerType: k(`CASE WHEN o."isFirstOrder" THEN 'new' ELSE 'returning' END`),
  orderNumber: k(`CASE WHEN o."customerId" IS NULL THEN '${UNKNOWN}' WHEN o."customerOrderIndex" >= 10 THEN '10+' WHEN o."customerOrderIndex" >= 5 THEN '5-9' ELSE GREATEST(1, o."customerOrderIndex")::text END`),
  discountCode: k(`COALESCE(${joined(`string_to_array(upper(array_to_string(o."discountCodes", E'\\x02')), E'\\x02')`)}, '${NONE}')`),
  usedDiscount: k(`CASE WHEN o.discounts > 0 OR cardinality(o."discountCodes") > 0 OR cardinality(o."shipPromos") > 0 THEN 'yes' ELSE 'no' END`),
  orderValue: k(bands(`o."totalSales"`, [[0.01, "$0"], [25, "Under $25"], [50, "$25 to $50"], [75, "$50 to $75"], [100, "$75 to $100"], [150, "$100 to $150"], [250, "$150 to $250"]], "$250 or more")),
  orderItems: k(bands("o.units", [[1, "No items"], [2, "1 item"], [3, "2 items"], [4, "3 items"], [5, "4 items"], [7, "5 or 6 items"], [13, "7 to 12 items"]], "More than 12 items")),
  paymentMethod: k(`COALESCE(NULLIF(o.gateway, ''), '${UNKNOWN}')`),
  paymentStatus: k(`COALESCE(o."financialStatus", '${UNKNOWN}')`), shippingStatus: k(`COALESCE(o."fulfillmentStatus", '${UNKNOWN}')`),
  freeShipping: k(`CASE WHEN o."shippingCharged" > 0 THEN 'paid' ELSE 'free' END`),
  orderTag: k(`COALESCE(${joined("o.tags")}, '${NONE}')`),
  country: k("COALESCE(NULLIF(o.country, ''), 'unknown')"), state: k(place("o.country", "o.province")),
  ...orderVisitDims,
};
const chan = (c: Built) => (c.channels.length ? sql`AND o."channelKey" IN (${Prisma.join(c.channels)})` : sql`AND false`);

// ------------------------------------------------------------------ ads and credit

const PLATFORM_CHANNEL = (p: string) => `CASE WHEN ${p} LIKE 'manual:%' THEN substr(${p}, 8) WHEN ${p} = 'impact' THEN 'affiliate' ELSE ${p} || '_paid' END`;
const adDims = (a: string): Record<string, Key> => ({
  platform: k(`COALESCE(${a}.platform, '')`),
  campaign: k(`COALESCE(${a}.platform, '') || ':' || COALESCE(${a}."campaignId", '')`, "MAX(ce.name)"),
  adset: k(`COALESCE(${a}.platform, '') || ':' || COALESCE(${a}."adsetId", '')`, "MAX(se.name)"),
  ad: k(`COALESCE(${a}.platform, '') || ':' || COALESCE(${a}."adId", '')`, "MAX(ae.name)"),
  adFormat: k(`COALESCE(ae.format, '${UNKNOWN}')`),
  campaignType: k(`COALESCE(ce.objective, '${UNKNOWN}')`),
  adLandingPage: k(`CASE WHEN COALESCE(ae."landingUrl", '') = '' THEN '${UNKNOWN}' ELSE ${page(`ae."landingUrl"`)} END`),
});
/** Breakdowns below the ad platform: they need credit tied to its campaign, ad set and ad. */
export const TIED_DIMS = ["campaign", "adset", "ad", "adFormat", "campaignType", "adLandingPage"];
const adJoins = (c: Built, a: string) => {
  const A = raw(a), on = (...d: string[]) => d.some((x) => c.dims.has(x));
  return sql`${on("campaign", "campaignType") ? sql`LEFT JOIN "AdEntity" ce ON ce.id = ${A}.platform || ':campaign:' || ${A}."campaignId"` : empty}
    ${on("adset") ? sql`LEFT JOIN "AdEntity" se ON se.id = ${A}.platform || ':adset:' || ${A}."adsetId"` : empty}
    ${on("ad", "adFormat", "adLandingPage") ? sql`LEFT JOIN "AdEntity" ae ON ae.id = ${A}.platform || ':ad:' || ${A}."adId"` : empty}`;
};
/** Credit rows (alias c). Broken down by ad, the rows of ad channels come tied the way the Ads page ties them. */
export function creditRows(c: Built): Prisma.Sql {
  const base = sql`SELECT "orderId", channel, platform, "campaignId", "adsetId", "adId", weight, revenue::float8 revenue, profit::float8 profit, "isNewCustomer" "isNew"
    FROM "AttributionCredit" WHERE model = ${c.spec.credit.model} AND "window" = ${c.spec.credit.window}`;
  if (!c.tied) return sql`(${base})`;
  const t = c.tied.rows, col = <X,>(f: (r: Tied) => X) => t.map(f);
  return sql`(${base} AND channel NOT IN (${Prisma.join(c.tied.channels)}) UNION ALL
    SELECT * FROM unnest(${col((r) => r.orderId)}::text[], ${col((r) => r.channel)}::text[], ${col((r) => r.platform)}::text[], ${col((r) => r.campaignId ?? "")}::text[], ${col((r) => r.adsetId ?? "")}::text[],
      ${col((r) => r.adId ?? "")}::text[], ${col((r) => r.weight)}::float8[], ${col((r) => r.revenue)}::float8[], ${col((r) => r.profit)}::float8[], ${col((r) => r.isNew)}::bool[]))`;
}
export const creditJoins = (c: Built) => adJoins(c, "c");

// ------------------------------------------------------------------ website events

const visitWhere = (c: Built) => sql`${HUMAN} AND s."startedAt" >= ${c.b.gte} AND s."startedAt" < ${c.b.lt}`;
/** Events of these types, each with the visit it belongs to (dated by the visit, so rows line up with the visit numbers). */
const events = (types: string[], atoms: Record<string, string>, dims: Record<string, Key> = {}, more: (c: Built) => Prisma.Sql = () => empty): AreaSql => ({
  from: (c) => sql`"Event" e JOIN "WebSession" s ON s.id = e."sessionId" JOIN "Visitor" v ON v.id = s."visitorId" ${visitJoins(c)} ${more(c)}`,
  // A visit's events come within a day of its start: the range on ts lets the database read only those days.
  where: (c) => sql`${visitWhere(c)} AND e.type IN (${Prisma.join(types)}) AND e.ts >= ${c.b.gte}::timestamp - interval '1 hour' AND e.ts < ${c.b.lt}::timestamp + interval '1 day'`,
  time: raw(`s."startedAt"`), atoms: () => Object.fromEntries(Object.entries(atoms).map(([a, x]) => [a, raw(x)])), dims: { ...visitDims, ...dims },
});

export const AREAS: Record<Exclude<Area, "expenses">, AreaSql> = {
  sales: {
    from: (c) => sql`"SaleEntry" e JOIN "Order" o ON o.id = e."orderId" ${orderJoins(c)}`,
    where: (c) => sql`NOT o.test AND e."happenedAt" >= ${c.b.gte} AND e."happenedAt" < ${c.b.lt} ${chan(c)}`,
    time: raw(`e."happenedAt"`),
    atoms: () => {
      const net = raw("(e.gross - e.discounts - e.returns)");
      return {
        net: sql`SUM(${net})`, gross: sql`SUM(e.gross)`, discounts: sql`SUM(e.discounts)`, returns: sql`SUM(e.returns)`,
        shipping: sql`SUM(e.shipping)`, taxes: sql`SUM(e.taxes)`, total: sql`SUM(${net} + e.shipping + e.taxes + e.other)`,
        units: sql`SUM(e.units)`, orders: sql`COUNT(*) FILTER (WHERE e.counted)`, giftCards: sql`SUM(e."giftCards")`,
        newNet: sql`SUM(${net}) FILTER (WHERE o."isFirstOrder")`, retNet: sql`SUM(${net}) FILTER (WHERE NOT o."isFirstOrder")`,
        discountedOrders: sql`COUNT(*) FILTER (WHERE e.counted AND ${orderDims.usedDiscount.key} = 'yes')`,
        refundedOrders: sql`COUNT(DISTINCT e."orderId") FILTER (WHERE e.returns > 0)`,
      };
    },
    dims: orderDims,
  },
  // Shopify's per-product sales lines: what the Products page is built from (a return counts on the refund day).
  lines: {
    from: (c) => sql`"SaleLine" s JOIN "OrderLine" l ON l.id = s."lineId" JOIN "Order" o ON o.id = s."orderId" LEFT JOIN "Product" p ON p.id = l."productId" ${orderJoins(c)}`,
    where: (c) => sql`NOT o.test AND s."happenedAt" >= ${c.b.gte} AND s."happenedAt" < ${c.b.lt} ${chan(c)}`,
    time: raw(`s."happenedAt"`),
    atoms: () => {
      const net = raw("(s.gross - s.discounts - s.returns)"), sold = raw("s.kind = 'order' AND s.quantity > 0");
      return {
        net: sql`SUM(${net})`, gross: sql`SUM(s.gross)`, discounts: sql`SUM(s.discounts)`, returns: sql`SUM(s.returns)`,
        units: sql`SUM(s.quantity)`, orders: sql`COUNT(DISTINCT o.id) FILTER (WHERE ${sold})`,
        newNet: sql`SUM(${net}) FILTER (WHERE o."isFirstOrder")`, retNet: sql`SUM(${net}) FILTER (WHERE NOT o."isFirstOrder")`,
        // As on the Products page: a return gives the cost back only for units that went back to stock or never shipped.
        cogs: sql`SUM(l."unitCost" * CASE WHEN s.quantity >= 0 THEN s.quantity ELSE GREATEST(s.quantity, COALESCE(l."costQuantity", l.quantity) - l.quantity) END)`,
        customers: sql`COUNT(DISTINCT o."customerId") FILTER (WHERE ${sold})`,
        newCustomers: sql`COUNT(DISTINCT o."customerId") FILTER (WHERE ${sold} AND o."isFirstOrder")`,
        returningCustomers: sql`COUNT(DISTINCT o."customerId") FILTER (WHERE ${sold} AND NOT o."isFirstOrder")`,
      };
    },
    dims: {
      ...orderDims,
      product: { key: raw(`COALESCE(l."productId", lower(l.sku), l.title)`), label: PRODUCT_LABEL },
      variant: k(`COALESCE(l."variantId", lower(l.sku), l.title)`, `MAX(COALESCE(p.title, l.title)) || COALESCE(', ' || NULLIF(NULLIF(MAX(l.variant), ''), 'Default Title'), '') || COALESCE(E'\\x01' || MAX(l.sku), '')`),
      sku: k(`COALESCE(NULLIF(lower(btrim(l.sku)), ''), '${NONE}')`, `COALESCE(NULLIF(MAX(btrim(l.sku)), ''), 'No SKU')`),
      brand: k(`COALESCE(NULLIF(lower(btrim(p.vendor)), ''), '${UNKNOWN}')`, `COALESCE(MAX(NULLIF(btrim(p.vendor), '') COLLATE "C"), 'Not known')`),
      promotion: k(`COALESCE(${joined("l.promos")}, '${NONE}')`),
    },
  },
  // Costs and customers, from the orders placed in the period (a cancelled order carries no cost), as on Summary.
  orders: {
    from: (c) => sql`"Order" o LEFT JOIN "ShippingAdjustment" a ON a."orderId" = o.id ${orderJoins(c)}`,
    where: (c) => sql`NOT o.test AND o."processedAt" >= ${c.b.gte} AND o."processedAt" < ${c.b.lt} ${chan(c)}`,
    time: raw(`o."processedAt"`),
    atoms: () => {
      const live = raw(`FILTER (WHERE o."cancelledAt" IS NULL)`);
      return {
        paidOrders: sql`COUNT(*) FILTER (WHERE o."totalSales" > 0)`, cogs: sql`SUM(o.cogs) ${live}`,
        shippingCost: sql`SUM(COALESCE(o."shippingCost", 0) + COALESCE(a.amount, 0)) ${live}`,
        paymentFees: sql`SUM(o."paymentFees") ${live}`, channelFees: sql`SUM(o."channelFees") ${live}`,
        uncostedSales: sql`SUM(o."netSales") FILTER (WHERE o."cancelledAt" IS NULL AND (o.cogs IS NULL OR o."uncostedLines" > 0))`,
        cancelled: sql`COUNT(*) FILTER (WHERE o."cancelledAt" IS NOT NULL)`, customers: sql`COUNT(DISTINCT o."customerId")`,
        newCustomers: sql`COUNT(DISTINCT o."customerId") FILTER (WHERE o."isFirstOrder")`,
        returningCustomers: sql`COUNT(DISTINCT o."customerId") FILTER (WHERE NOT o."isFirstOrder")`,
      };
    },
    dims: orderDims,
  },
  // Ad platforms' daily rows plus other marketing spend, with today's part-day cut the same as the Summary page.
  ads: {
    from: (c) => {
      const w = (x: string) => sql`s.${raw(x)} * ${adWeight(c.cut, "s")} ${raw(x)}`;
      return sql`(
      SELECT s.date, s.platform, s."campaignId", s."adsetId", s."adId", ${Prisma.join(["spend", "impressions", "clicks", `"platValue"`, `"platPurchases"`, "video3s", `"videoP100"`].map(w))}
        FROM "AdStatDaily" s WHERE s.date >= ${new Date(c.range.from)}::date AND s.date <= ${new Date(c.range.to)}::date
      UNION ALL
      SELECT m.date, 'manual:' || m.channel, NULL, NULL, NULL, m.amount * ${dayWeight(c.cut, "m")}, 0, 0, 0, 0, 0, 0
        FROM "ManualSpend" m WHERE m.date >= ${new Date(c.range.from)}::date AND m.date <= ${new Date(c.range.to)}::date
    ) ad ${adJoins(c, "ad")}`;
    },
    where: () => sql`true`,
    time: raw("ad.date"), date: true,
    atoms: () => {
      const sums = Object.fromEntries(["spend", "impressions", "clicks", "platValue", "platPurchases", "video3s", "videoP100"].map((x) => [x, `SUM(ad."${x}")`]));
      return Object.fromEntries([
        ...Object.entries(sums), ...["meta", "google"].flatMap((p) => ["spend", "impressions", "clicks", "platValue", "platPurchases"].map((x) => [`${p}_${x}`, `${sums[x]} FILTER (WHERE ad.platform = '${p}')`])),
        ["videoImpressions", "SUM(ad.impressions) FILTER (WHERE ad.video3s > 0)"],
      ].map(([a, x]) => [a, raw(x)]));
    },
    dims: { ...adDims("ad"), marketingChannel: k(PLATFORM_CHANNEL("ad.platform")) },
  },
  // Our own credit for each order (the picked model and window), dated by the order, as on the Attribution page.
  credit: {
    from: (c) => sql`${creditRows(c)} c JOIN "Order" o ON o.id = c."orderId" ${creditJoins(c)} ${orderJoins(c)}`,
    where: (c) => sql`o."cancelledAt" IS NULL AND o."processedAt" >= ${c.b.gte} AND o."processedAt" < ${c.b.lt} ${chan(c)}`,
    time: raw(`o."processedAt"`),
    atoms: () => ({
      revenue: sql`SUM(c.revenue)`, orders: sql`SUM(c.weight)`, profit: sql`SUM(c.profit)`,
      newOrders: sql`SUM(c.weight) FILTER (WHERE c."isNew")`, newRevenue: sql`SUM(c.revenue) FILTER (WHERE c."isNew")`,
      adRevenue: sql`SUM(c.revenue) FILTER (WHERE c.channel IN ('meta_paid', 'google_paid', 'tiktok_paid'))`,
      meta_revenue: sql`SUM(c.revenue) FILTER (WHERE c.channel = 'meta_paid')`, google_revenue: sql`SUM(c.revenue) FILTER (WHERE c.channel = 'google_paid')`,
    }),
    dims: { ...orderDims, ...adDims("c"), marketingChannel: k("c.channel") },
  },
  // Visits by people (bots and the team's own visits left out), as on the Website pages.
  web: {
    from: (c) => sql`"WebSession" s JOIN "Visitor" v ON v.id = s."visitorId" ${visitJoins(c)}`,
    where: visitWhere,
    time: raw(`s."startedAt"`),
    atoms: (c) => ({
      sessions: sql`COUNT(*)`, visitors: sql`COUNT(DISTINCT s."visitorId")`,
      newVisitors: sql`COUNT(DISTINCT s."visitorId") FILTER (WHERE v."firstSeen" >= ${c.b.gte})`,
      buyers: sql`COUNT(DISTINCT s."visitorId") FILTER (WHERE s."orderId" IS NOT NULL)`,
      purchaseSessions: sql`COUNT(*) FILTER (WHERE s."orderId" IS NOT NULL)`,
      atcSessions: sql`COUNT(*) FILTER (WHERE s."maxStep" >= 4)`, checkoutSessions: sql`COUNT(*) FILTER (WHERE s."maxStep" >= 6)`,
      cartBought: sql`COUNT(*) FILTER (WHERE s."maxStep" >= 4 AND s."orderId" IS NOT NULL)`,
      bounces: sql`COUNT(*) FILTER (WHERE s.pageviews <= 1 AND s."engagedMs" < 10000)`,
      pageviews: sql`SUM(s.pageviews)`, engagedMs: sql`SUM(s."engagedMs")`, revenue: sql`SUM(s.revenue)`,
      rageSessions: sql`COUNT(*) FILTER (WHERE s."rageClicks" > 0)`, deadSessions: sql`COUNT(*) FILTER (WHERE s."deadClicks" > 0)`, errorSessions: sql`COUNT(*) FILTER (WHERE s.errors > 0)`,
    }),
    dims: visitDims,
  },
  // The pages people opened, each with its visit: a visit counts once under every page it saw.
  pages: events(["page_view"], {
    views: "COUNT(*)", sessions: `COUNT(DISTINCT s.id)`, visitors: `COUNT(DISTINCT s."visitorId")`,
    buyers: `COUNT(DISTINCT s."visitorId") FILTER (WHERE s."orderId" IS NOT NULL)`, purchaseSessions: `COUNT(DISTINCT s.id) FILTER (WHERE s."orderId" IS NOT NULL)`,
    atcSessions: `COUNT(DISTINCT s.id) FILTER (WHERE s."maxStep" >= 4)`, checkoutSessions: `COUNT(DISTINCT s.id) FILTER (WHERE s."maxStep" >= 6)`,
    cartBought: `COUNT(DISTINCT s.id) FILTER (WHERE s."maxStep" >= 4 AND s."orderId" IS NOT NULL)`,
  }, { page: k(page("e.path")), pageType: k(kind("e.path")) }),
  views: events(["product_viewed"], { views: "COUNT(*)", sessions: "COUNT(DISTINCT s.id)" },
    { product: { key: raw(`COALESCE(e.props->>'productId', '${UNKNOWN}')`), label: sql`MAX(p.title) || COALESCE(E'\x01' || MAX(p.handle), '')` } },
    (c) => (c.dims.has("product") ? sql`LEFT JOIN "Product" p ON p.id = e.props->>'productId'` : empty)),
  carts: events(["add_to_cart", "remove_from_cart"], { adds: "COUNT(*) FILTER (WHERE e.type = 'add_to_cart')", removals: "COUNT(*) FILTER (WHERE e.type = 'remove_from_cart')" }),
  searches: events(["search_submitted"], { searches: "COUNT(*) FILTER (WHERE COALESCE(e.props->>'q', '') <> '')", empty: "COUNT(*) FILTER (WHERE COALESCE(e.props->>'q', '') <> '' AND e.props->>'results' = '0')" },
    { searchTerm: k(`COALESCE(NULLIF(lower(btrim(e.props->>'q')), ''), '${NONE}')`) }),
  codes: events(["discount_tried"], { tried: "COUNT(*)" }, { discountCode: k(`COALESCE(NULLIF(upper(btrim(e.props->>'code')), ''), '${NONE}')`) }),
  // What Klaviyo and Shopify Email report, by day.
  email: {
    from: () => sql`"EmailStatDaily" m`,
    where: (c) => sql`m.date >= ${new Date(c.range.from)}::date AND m.date <= ${new Date(c.range.to)}::date`,
    time: raw("m.date"), date: true,
    atoms: (c) => {
      const w = dayWeight(c.cut, "m"), sum = (x: string, ch: string) => sql`SUM(m.${raw(x)} * ${w}) FILTER (WHERE m.channel = ${ch})`;
      return {
        emailSent: sum("recipients", "email"), emailOpens: sum("opens", "email"), emailClicks: sum("clicks", "email"), emailUnsubs: sum("unsubscribes", "email"),
        emailRevenue: sum(`"platRevenue"`, "email"), emailOrders: sum(`"platOrders"`, "email"),
        smsSent: sum("recipients", "sms"), smsClicks: sum("clicks", "sms"), smsRevenue: sum(`"platRevenue"`, "sms"), smsOrders: sum(`"platOrders"`, "sms"),
      };
    },
    dims: { emailMessage: k(`m.source || ':' || m.kind || ':' || m."externalId"`, "MAX(m.name)"), emailType: k("m.kind"), emailTool: k("m.source") },
  },
};
