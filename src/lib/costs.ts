// Apply costs to orders: COGS per line (unit cost as of the order date),
// payment fees (actual Shopify Payments fee, else the gateway rule) and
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

export type FeeRule = { gateway: string | null; pct: number; fixed: number };

export async function applyCosts(where: Prisma.OrderWhereInput = {}, opts: { book?: CostBook } = {}) {
  const book = opts.book ?? (await CostBook.load());
  const rules = await prisma.expenseRule.findMany({ where: { kind: { in: ["payment_pct", "shipping_per_order"] } } });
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
        const c = book.costOn(l.sku, o.processedAt);
        if (c == null) { if (Number(l.price) > 0) uncosted++; continue; }
        cogs += c * l.quantity;
        if (l.unitCost == null || Number(l.unitCost) !== c) await prisma.orderLine.update({ where: { id: l.id }, data: { unitCost: c } });
      }
      const data: Prisma.OrderUpdateInput = { cogs: Math.round(cogs * 100) / 100, uncostedLines: uncosted };
      if (o.paymentFees == null) {
        const rule = feeRules.find((r) => r.gateway && o.gateway?.includes(r.gateway)) ?? feeRules.find((r) => !r.gateway);
        const total = Number(o.totalSales);
        if (rule && total > 0) data.paymentFees = Math.round((total * rule.pct / 100 + rule.fixed) * 100) / 100;
      }
      if (o.shippingCost == null && shipRule && o.units > 0) { data.shippingCost = Number(shipRule.amount); data.shippingSource = "rule"; }
      await prisma.order.update({ where: { id: o.id }, data });
      n++;
    }
    cursor = orders[orders.length - 1].id;
  }
  return n;
}
