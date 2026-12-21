// Apply costs to orders: COGS per line (unit cost as of the order date),
// payment fees (actual Shopify Payments fee, else the gateway rule),
// marketplace commission (Faire's figure on the order, else the channel's fee rule) and
// shipping (actual label cost, else the shipping rule).
import { Prisma } from "@prisma/client";
import { prisma } from "./db";

type CostRow = { sku: string; effectiveFrom: Date; cost: number; source: string };

export class CostBook {
  private bySku = new Map<string, CostRow[]>();
  constructor(rows: CostRow[]) {
    for (const r of rows) {
      const k = r.sku.toLowerCase();
      const list = this.bySku.get(k) ?? [];
      list.push(r);
      this.bySku.set(k, list);
    }
    for (const list of this.bySku.values()) list.sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime() || (a.source === "manual" ? 1 : -1));
  }
  /**
   * Unit cost of a SKU on a date. A SKU with no cost of its own is costed from what it is made of (see sameAs):
   * a holiday "-HOL" edition as its everyday SKU, a pack SKU listing its bottles ("PW-SY-5505/92/676") as the sum of them.
   */
  costOn(sku: string | null | undefined, at: Date): number | null {
    if (!sku) return null;
    const own = this.ownCost(sku, at);
    if (own != null) return own;
    for (const parts of sameAs(sku)) {
      const costs = parts.map((p) => this.ownCost(p, at));
      if (costs.every((c) => c != null)) return Math.round(costs.reduce((a, c) => a + c!, 0) * 10000) / 10000;
    }
    return null;
  }
  /** The SKU's own cost: the latest row at or before the date, manual beating hub on the same day. Falls back to the earliest known cost. */
  private ownCost(sku: string, at: Date): number | null {
    const list = this.bySku.get(sku.toLowerCase());
    if (!list?.length) return null;
    let hit: CostRow | null = null;
    for (const r of list) if (r.effectiveFrom.getTime() <= at.getTime()) hit = r;
    return (hit ?? list[0]).cost;
  }
  static async load() {
    const rows = await prisma.unitCost.findMany({ select: { sku: true, effectiveFrom: true, cost: true, source: true } });
    return new CostBook(rows.map((r) => ({ ...r, cost: Number(r.cost) })));
  }
}

/**
 * What a SKU with no cost of its own is made of, best guess first; each entry is a list of SKUs whose costs add up to it.
 * - "-HOL" holiday editions are the everyday product in holiday dress: "F-SY-Mix-5536-HOL" -> "F-SY-Mix-5536".
 * - "Mix" / Faire names of a single bottle: "F-SY-Mix-5536" -> "SY-5536".
 * - Pack SKUs name their bottles, each part replacing the end of the first number:
 *   "PW-SY-5505/92/676/641" -> SY-5505, SY-5592, SY-5676, SY-5641 (tried with the pack's own prefix, then plain "SY-").
 */
export function sameAs(sku: string): string[][] {
  const out: string[][] = [];
  const add = (list: string[]) => { if (list.length && !out.some((x) => x.join("|").toLowerCase() === list.join("|").toLowerCase())) out.push(list); };
  const base = sku.replace(/-HOL$/i, "");
  const tries = base !== sku ? [base] : [];
  const single = base.match(/^(?:[A-Z]+-)*?SY-(?:Mix-)?(\d{3,})$/i);
  if (single) tries.push(`SY-${single[1]}`);
  for (const t of tries) add([t]);
  const pack = base.match(/^(.*?)(\d{3,})((?:\/\d+)+)$/);
  if (pack) {
    const [, pre, first, rest] = pack;
    const nums = [first, ...rest.split("/").filter(Boolean).map((p) => (p.length >= first.length ? p : first.slice(0, first.length - p.length) + p))];
    const prefixes = [pre, /SY-$/i.test(pre) ? "SY-" : null].filter((p): p is string => p != null);
    for (const p of prefixes) add(nums.map((x) => `${p}${x}`));
  }
  return out;
}

/**
 * Wholesale orders (Faire) sell a case SKU such as "BB-5719-Case-12" by the single unit: quantity 48 at $3.73
 * each, while Inventory Hub's cost for that SKU is for the whole case. When the cost of a "-Case-N" SKU is
 * higher than the price charged per unit, the line is counted in units, so the unit cost is the case cost / N.
 */
export function lineUnitCost(sku: string | null | undefined, price: number, cost: number): number {
  const m = sku?.match(/-case-(\d+)$/i);
  const n = m ? Number(m[1]) : 0;
  return n > 1 && price > 0 && cost > price ? Math.round((cost / n) * 10000) / 10000 : cost;
}

export type FeeRule = { gateway: string | null; pct: number; fixed: number };
export type ChannelFeeRule = { channelKeys: string[]; pct: number; fixed: number; startDate: Date; endDate: Date | null };

/**
 * A marketplace's commission for one order from its fee rule ("channel_pct": % of what the buyer paid
 * for products and shipping, plus a fixed amount per order), for the rule in effect on the order date.
 * Null when no rule covers the order's channel.
 */
export function channelFeeFor(o: { channelKey: string; processedAt: Date; netSales: number; shippingCharged: number }, rules: ChannelFeeRule[]): number | null {
  const t = o.processedAt.getTime();
  const rule = rules
    .filter((r) => r.channelKeys.includes(o.channelKey) && r.startDate.getTime() <= t && (!r.endDate || r.endDate.getTime() + 86_400_000 > t))
    .sort((a, b) => b.startDate.getTime() - a.startDate.getTime())[0];
  if (!rule) return null;
  const base = o.netSales + o.shippingCharged;
  return base > 0 ? Math.round((base * rule.pct / 100 + rule.fixed) * 100) / 100 : 0;
}

export async function applyCosts(where: Prisma.OrderWhereInput = {}, opts: { book?: CostBook } = {}) {
  const book = opts.book ?? (await CostBook.load());
  const rules = await prisma.expenseRule.findMany({ where: { kind: { in: ["payment_pct", "shipping_per_order", "channel_pct"] } } });
  const channelRules: ChannelFeeRule[] = rules.filter((r) => r.kind === "channel_pct")
    .map((r) => ({ channelKeys: r.channelKeys, pct: Number(r.amount), fixed: Number(r.fixedAdd), startDate: r.startDate, endDate: r.endDate }));
  const feeRules: FeeRule[] = rules.filter((r) => r.kind === "payment_pct").map((r) => ({ gateway: r.gateway, pct: Number(r.amount), fixed: Number(r.fixedAdd) }));
  const shipRule = rules.find((r) => r.kind === "shipping_per_order");
  let cursor: string | undefined;
  let n = 0;
  for (;;) {
    const orders = await prisma.order.findMany({ where, include: { lines: true }, take: 500, orderBy: { id: "asc" }, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
    if (!orders.length) break;
    for (const o of orders) {
      let cogs = 0, uncosted = 0;
      for (const l of o.lines) {
        // A bundle line with no cost of its own costs what the items picked inside it cost (all of them, or it stays uncosted).
        const own = book.costOn(l.sku, o.processedAt);
        const partCosts = own == null && l.parts?.length ? l.parts.map((p) => book.costOn(p, o.processedAt)) : [];
        const raw = own ?? (partCosts.length && partCosts.every((c) => c != null) ? partCosts.reduce((a: number, c) => a + c!, 0) : null);
        if (raw == null) { if (Number(l.price) > 0) uncosted++; continue; }
        const c = lineUnitCost(l.sku, Number(l.price), raw);
        cogs += c * (l.costQuantity ?? l.quantity);
        if (l.unitCost == null || Number(l.unitCost) !== Math.round(c * 10000) / 10000) await prisma.orderLine.update({ where: { id: l.id }, data: { unitCost: c } });
      }
      const data: Prisma.OrderUpdateInput = { cogs: Math.round(cogs * 100) / 100, uncostedLines: uncosted };
      // What Shopify Payments kept, from its payout ledger, is the order's fee (Shop Pay Installments orders have it nowhere else).
      if (o.payoutFees != null) {
        if (o.paymentFees == null || Number(o.paymentFees) !== Number(o.payoutFees)) data.paymentFees = Number(o.payoutFees);
      } else if (o.paymentFees == null) {
        const rule = feeRules.find((r) => r.gateway && o.gateway?.includes(r.gateway)) ?? feeRules.find((r) => !r.gateway);
        const total = Number(o.totalSales);
        if (rule && total > 0) data.paymentFees = Math.round((total * rule.pct / 100 + rule.fixed) * 100) / 100;
      }
      // Marketplace commission: Faire's own figure stays; every other order follows its channel's fee rule (re-applied, so a changed rule reaches old orders).
      if (o.channelFeesSource !== "faire") {
        const fee = channelFeeFor({ channelKey: o.channelKey, processedAt: o.processedAt, netSales: Number(o.netSales), shippingCharged: Number(o.shippingCharged) }, channelRules);
        const now = o.channelFees == null ? null : Number(o.channelFees);
        if (fee !== now) { data.channelFees = fee; data.channelFeesSource = fee == null ? null : "rule"; }
      }
      if (o.shippingCost == null && shipRule && o.units > 0) { data.shippingCost = Number(shipRule.amount); data.shippingSource = "rule"; }
      // The hourly run goes over every order; most come out the same, and rewriting them all kept the database busy.
      const same = Object.keys(data).length === 2 && o.cogs != null && Number(o.cogs) === data.cogs && o.uncostedLines === data.uncostedLines;
      if (!same) await prisma.order.update({ where: { id: o.id }, data });
      n++;
    }
    cursor = orders[orders.length - 1].id;
  }
  return n;
}
