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
  /** Unit cost of a SKU on a date: the latest row at or before it, manual beating hub on the same day. Falls back to the earliest known cost. */
  costOn(sku: string | null | undefined, at: Date): number | null {
    if (!sku) return null;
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
      if (o.paymentFees == null) {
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
