// Per-unit profit maths for one product, the price simulator and the plain-language "quick read".
// Pure functions only (no database), so the product page, its tests and the preview all share them.
//
// How a product's per-unit numbers are built (the glossary says the same in words):
//  - Sales side comes from Shopify's per-product sales ledger, counted on the day each sale or refund happened
//    (the same data as the Products list): full price, discounts, refunds, product cost of units that shipped.
//  - Shipping and payment fees are costs of the item itself, as if it were the only thing in the order: the label
//    and the fee of orders that had only this product (per unit), shipping the buyer paid in those orders too.
//    Orders with other items in the box would make it look cheaper than it is (the box's label split many ways).
//    When fewer than MIN_ALONE orders had only this product, its share of mixed orders' labels is used instead,
//    split by what each item in the box costs to ship on its own (not by item count) and marked as an estimate.
//  - Marketplace fees are a percentage of what was paid, so they are shared over the order by value.
//    Counted for orders placed in these dates (not cancelled).
//  - Ad cost: each ad channel's spend for these dates is shared over the orders our attribution credits to it,
//    by sales; this product carries the share of its lines in those orders. Shop Campaigns are paid per sale on
//    the Shop app, so their cost is shared over Shop orders. Spend with no credited sales to go on is spread
//    over every order by sales.
//  - "Per unit" means per unit sold (before returns). A unit is one item as it sells: a 3-pack is one unit.

export type Econ = {
  sold: number; returned: number; gross: number; discounts: number; returns: number; cogs: number; uncostedUnits: number;
  ordered: number; ship: number; shipCharged: number; payFees: number; chanFees: number; ads: number; noShipUnits: number; noFeeUnits: number;
  /** orders with only this product (and a label): how many, units, their labels and shipping paid */
  aloneOrders: number; aloneUnits: number; aloneShip: number; aloneShipCharged: number;
  /** orders with only this product (and a payment fee): units and fees */
  aloneFeeOrders: number; aloneFeeUnits: number; aloneFees: number; noPayUnits: number;
  /** orders with other items too (and a label): units, and this product's fair share of those labels */
  mixedUnits: number; mixedShip: number;
};
export type EconRow = Econ & { channelKey: string; channelName: string; sku: string | null; variant: string | null };

export const ZERO: Econ = {
  sold: 0, returned: 0, gross: 0, discounts: 0, returns: 0, cogs: 0, uncostedUnits: 0, ordered: 0, ship: 0, shipCharged: 0, payFees: 0, chanFees: 0, ads: 0, noShipUnits: 0, noFeeUnits: 0,
  aloneOrders: 0, aloneUnits: 0, aloneShip: 0, aloneShipCharged: 0, aloneFeeOrders: 0, aloneFeeUnits: 0, aloneFees: 0, noPayUnits: 0, mixedUnits: 0, mixedShip: 0,
};

/** Orders with only this product needed before their label is trusted as "what it costs to ship on its own". */
export const MIN_ALONE = 5;

/** What one unit costs to ship and take payment for on its own (per unit that has a label / a payment fee). */
export type ItemRates = { ship: number; shipCharged: number; payFee: number; basis: "alone" | "shared"; aloneOrders: number };

/** The item's own rates from orders that had only this product; falls back to `fallback`, then to its share of mixed orders. */
export function itemRates(e: Econ, fallback?: ItemRates | null): ItemRates {
  const labeled = e.ordered - e.noShipUnits, payable = e.ordered - e.noPayUnits;
  const alone = e.aloneOrders >= MIN_ALONE && e.aloneUnits > 0;
  const ship = alone
    ? { ship: e.aloneShip / e.aloneUnits, shipCharged: e.aloneShipCharged / e.aloneUnits, basis: "alone" as const }
    : fallback && fallback.basis === "alone"
      ? { ship: fallback.ship, shipCharged: fallback.shipCharged, basis: "alone" as const }
      : { ship: e.mixedUnits > 0 ? e.mixedShip / e.mixedUnits : div(e.ship, labeled), shipCharged: div(e.shipCharged, labeled), basis: "shared" as const };
  const payFee = e.aloneFeeOrders >= MIN_ALONE && e.aloneFeeUnits > 0 ? e.aloneFees / e.aloneFeeUnits
    : fallback && fallback.basis === "alone" ? fallback.payFee : div(e.payFees, payable);
  return { ...ship, payFee, aloneOrders: alone || !fallback || fallback.basis !== "alone" ? e.aloneOrders : fallback.aloneOrders };
}

export function sumEcon(rows: Econ[]): Econ {
  const out = { ...ZERO };
  for (const r of rows) for (const k of Object.keys(ZERO) as (keyof Econ)[]) out[k] += r[k];
  return out;
}

export type PerUnit = {
  units: number; fullPrice: number; discount: number; refunds: number; netPrice: number; shipCharged: number;
  cost: number; ship: number; payFee: number; chanFee: number; ads: number;
  profitBeforeAds: number; profit: number; margin: number | null; marginBeforeAds: number | null;
  /** totals over the units sold */
  netSales: number; profitTotal: number; profitBeforeAdsTotal: number;
  /** shares of units with something missing, 0..1 */
  missingCost: number; missingShip: number; missingFee: number;
  /** how shipping was costed: "alone" = orders with only this product; "shared" = its share of mixed orders (estimate) */
  shipBasis: "alone" | "shared"; aloneOrders: number;
  /** label per unit when it shipped with other items (its fair share of the box), and the share of labeled units that did */
  shipMixed: number | null; mixedShare: number;
};

const div = (a: number, b: number) => (b ? a / b : 0);

/** Per-unit numbers from summed sales and costs. Order costs are a rate per ordered unit, applied to units sold.
 *  Shipping and payment fee are the item's own (see itemRates); `fallback` is the whole product's, for a channel or SKU with few orders of its own. */
export function perUnit(e: Econ, fallback?: ItemRates | null): PerUnit {
  const u = e.sold, o = e.ordered;
  const fullPrice = div(e.gross, u), discount = div(e.discounts, u), refunds = div(e.returns, u);
  const netPrice = fullPrice - discount - refunds;
  const r = itemRates(e, fallback);
  const labeledShare = div(e.ordered - e.noShipUnits, o), payShare = div(e.ordered - e.noPayUnits, o);
  const shipCharged = r.shipCharged * labeledShare, ship = r.ship * labeledShare, payFee = r.payFee * payShare;
  const chanFee = div(e.chanFees, o), ads = div(e.ads, o);
  const cost = div(e.cogs, u);
  const profitBeforeAds = netPrice + shipCharged - cost - ship - payFee - chanFee;
  const profit = profitBeforeAds - ads;
  return {
    units: u, fullPrice, discount, refunds, netPrice, shipCharged, cost, ship, payFee, chanFee, ads,
    profitBeforeAds, profit, margin: netPrice > 0 ? profit / netPrice : null, marginBeforeAds: netPrice > 0 ? profitBeforeAds / netPrice : null,
    netSales: e.gross - e.discounts - e.returns, profitTotal: profit * u, profitBeforeAdsTotal: profitBeforeAds * u,
    missingCost: div(e.uncostedUnits, u), missingShip: div(e.noShipUnits, o), missingFee: div(e.noFeeUnits, o),
    shipBasis: r.basis, aloneOrders: r.aloneOrders,
    shipMixed: e.mixedUnits > 0 ? e.mixedShip / e.mixedUnits : null, mixedShare: div(e.mixedUnits, e.mixedUnits + e.aloneUnits),
  };
}

export type Sim = {
  change: number; price: number; profitBeforeAds: number; profit: number; margin: number | null;
  /** units needed to make the same total profit as today, as a multiple of today's units (null when it can't) */
  unitsFactor: number | null;
};

/** Fees are a share of what the buyer pays (products + shipping), so they move with the price; every other cost stays the same per unit. */
export function feeRate(p: PerUnit) {
  return div(p.payFee + p.chanFee, p.netPrice + p.shipCharged);
}

/** Profit per unit if the price paid moved by `change` (-0.1 = 10% cheaper). */
export function simulate(p: PerUnit, change: number): Sim {
  const f = feeRate(p);
  const price = p.netPrice * (1 + change);
  const fees = f * (price + p.shipCharged);
  const profitBeforeAds = price + p.shipCharged - p.cost - p.ship - fees;
  const profit = profitBeforeAds - p.ads;
  return {
    change, price, profitBeforeAds, profit, margin: price > 0 ? profit / price : null,
    unitsFactor: profit > 0 && p.profit > 0 ? p.profit / profit : null,
  };
}

/** The price paid at which one unit stops making money (after ads, or before ads). */
export function breakEvenPrice(p: PerUnit, withAds = true): number {
  const f = feeRate(p);
  if (f >= 1) return Infinity;
  return (p.cost + p.ship + (withAds ? p.ads : 0) - p.shipCharged * (1 - f)) / (1 - f);
}

// ---------------------------------------------------------------- quick read

export type Customers = {
  buyers: number;
  /** of buyers whose first purchase is at least `days` old, how many bought it again within `days` */
  curve: { days: number; eligible: number; again: number; anyAgain: number }[];
  medianDays: number | null; p25: number | null; p75: number | null; reorders: number; reliable: boolean;
  next: { key: string; productId: string | null; title: string; customers: number; same: boolean }[]; nextBase: number;
  ltv: { customers: number; net: number; orders: number; baseCustomers: number; baseNet: number; baseOrders: number } | null;
};

export type RangeMix = { units: number; newUnits: number; discUnits: number; discAmount: number; grossAmount: number; codes: { code: string; orders: number }[] };

const money = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export type ChannelUnit = { channelKey: string; channelName: string; p: PerUnit };

/** How many more units a cheaper price needs, in words. */
export function unitsWords(f: number | null): string {
  if (f == null) return "far more units";
  if (f >= 1.95) return `about ${f >= 10 ? Math.round(f) : Math.round(f * 2) / 2} times as many units`;
  return `${Math.round((f - 1) * 100)}% more units`;
}

/** Three to five plain sentences, most important first. */
export function quickRead(p: PerUnit, opts: { channels: ChannelUnit[]; customers: Customers | null; mix: RangeMix | null }): { text: string; tone?: "good" | "bad" }[] {
  const out: { text: string; tone?: "good" | "bad" }[] = [];
  if (p.units < 1) return [{ text: "No units sold in these dates, so there is nothing to work out yet. Try a longer date range." }];
  // 1. what a unit earns
  out.push({
    text: p.profit >= 0
      ? `Each unit sells for ${money(p.netPrice)} on average and leaves ${money(p.profit)} profit after every cost we know, ads included (${pct(p.margin ?? 0)} of the price).`
      : `Each unit sells for ${money(p.netPrice)} on average and loses ${money(-p.profit)} once every cost we know is paid, ads included.`,
    tone: p.profit >= 0 ? "good" : "bad",
  });
  if (p.missingCost > 0.05) out.push({ text: `${pct(p.missingCost)} of units have no product cost on file, so profit reads too high until a cost is added.`, tone: "bad" });
  // 2. biggest cost
  const costs: [string, number][] = [["product cost", p.cost], ["shipping (label less what the buyer paid)", p.ship - p.shipCharged], ["fees", p.payFee + p.chanFee], ["ads", p.ads], ["discounts", p.discount]];
  const [bigName, big] = costs.sort((a, b) => b[1] - a[1])[0];
  const m = opts.mix;
  if (big > 0 && p.fullPrice > 0) {
    let t = `The biggest cost is ${bigName}: ${money(big)} a unit, ${pct(big / p.fullPrice)} of the ${money(p.fullPrice)} full price.`;
    if (bigName === "discounts" && m && m.units >= 20) t += ` ${pct(m.discUnits / m.units)} of units sold with a discount${m.codes.length ? ` (most used: ${m.codes.slice(0, 2).map((c) => c.code).join(", ")})` : ""}.`;
    out.push({ text: t });
  }
  // 3. room on price
  const be = breakEvenPrice(p);
  if (p.profit > 0 && Number.isFinite(be) && p.netPrice > 0) {
    const room = 1 - be / p.netPrice;
    const ten = simulate(p, -0.1);
    out.push({ text: room < 0.1
      ? `There is little room to go cheaper: below ${money(be)} paid on average (${pct(room)} less) a unit loses money, and 10% off would need ${unitsWords(ten.unitsFactor)} to make the same profit.`
      : `The price could drop ${pct(room)} (to ${money(be)} paid on average) before a unit stops making money. At 10% cheaper you would need ${unitsWords(ten.unitsFactor)} to make the same profit.` });
  } else if (p.profit <= 0 && Number.isFinite(be)) {
    out.push({ text: `To break even after ads the average price paid would need to be ${money(be)}, or the costs above would need to come down.`, tone: "bad" });
  }
  // 4. free units pulling the average down
  const free = opts.channels.filter((x) => x.p.units >= 5 && x.p.netPrice < 0.5);
  const freeUnits = free.reduce((a, x) => a + x.p.units, 0);
  if (freeUnits / p.units >= 0.05) out.push({ text: `${Math.round(freeUnits).toLocaleString()} units (${pct(freeUnits / p.units)}) went out for free on ${free.map((x) => x.channelName).join(" and ")}, which pulls the averages down. Leave ${free.length > 1 ? "those channels" : "that channel"} out at the top to see paid sales only.` });
  // 5. repeat buying
  const c = opts.customers;
  const c180 = c?.curve.find((x) => x.days === 180);
  if (c && c180 && c180.eligible >= 20) {
    const rate = c180.again / c180.eligible;
    out.push({ text: `${pct(rate)} of buyers buy it again within 6 months${c.medianDays && c.reliable ? `, usually after about ${Math.round(c.medianDays)} days` : ""}.` });
  }
  // 6. channel spread
  const ch = opts.channels.filter((x) => x.p.units >= 20 && x.p.netPrice >= 0.5);
  if (ch.length >= 2) {
    const best = ch.reduce((a, b) => (b.p.profit > a.p.profit ? b : a)), worst = ch.reduce((a, b) => (b.p.profit < a.p.profit ? b : a));
    if (best !== worst && best.p.profit - worst.p.profit > 0.5) out.push({ text: `It earns the most per unit on ${best.channelName} (${money(best.p.profit)}) and the least on ${worst.channelName} (${money(worst.p.profit)}).` });
  }
  return out.slice(0, 5);
}

// ---------------------------------------------------------------- links and money, safe for the browser

export const usd = (v: number) => (v < 0 ? "−" : "") + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function productLink(k: { productId?: string | null; sku?: string | null; title?: string | null }) {
  if (k.productId) return `/products/${encodeURIComponent(k.productId)}`;
  if (k.sku) return `/products/sku?sku=${encodeURIComponent(k.sku)}`;
  return `/products/item?title=${encodeURIComponent(k.title ?? "")}`;
}
