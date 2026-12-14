// What the carriers actually billed, from the invoices saved in the FBM app (read through Inventory Hub).
//
// FBM matches every invoice line to a label by tracking number and keeps, per channel, what the carrier
// billed for those labels next to the label price it recorded (Veeqo's, the same price the dashboard uses).
// The difference is what label prices miss: re-weighs, address corrections, surcharges, less any credits.
// Each month's difference for the channels that are this Shopify store is spread over that month's
// labelled orders in proportion to their label cost (ShippingAdjustment), and shipping cost adds it.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { STORE_TZ, addDayKey, todayKey } from "../tz";
import { hubShippingInvoices, type HubInvoice, type HubInvoiceChannel } from "./inventoryHub";

/** FBM's channel names for orders placed through this Shopify store (Target+ and Temu flow through it too). */
export const STORE_CHANNELS = ["shopify", "target", "temu"];
/** Order.shippingSource values that are a real label price (not a rule or nothing). */
export const LABEL_SOURCES = ["veeqo", "veeqo_api"];

const r2 = (v: number) => Math.round(v * 100) / 100;
const num = (v: unknown) => (v == null ? 0 : Number(v));

export type MonthDiff = {
  month: string; invoices: number; partialInvoices: number; billed: number; recorded: number; labels: number; recordedLabels: number;
  refundShare: number; unmatched: number; adjustment: number; otherChannelsBilled: number;
};

/** One invoice's contribution to its month, for the store's channels. Partial invoices count nothing (their label side is unknown). */
export function invoiceDiff(inv: Pick<HubInvoice, "total" | "refund" | "unmatched" | "partial" | "byChannel">, channels = STORE_CHANNELS) {
  const rows = (inv.byChannel ?? []) as HubInvoiceChannel[];
  const mine = rows.filter((c) => channels.includes(String(c.channel).toLowerCase()));
  const billed = mine.reduce((a, c) => a + num(c.invoiced), 0);
  const allBilled = rows.reduce((a, c) => a + num(c.invoiced), 0);
  const recorded = mine.reduce((a, c) => a + num(c.recorded), 0);
  // Credits are per invoice, not per channel: the store's share follows its share of the bill.
  const refundShare = inv.total > 0 ? num(inv.refund) * (billed / num(inv.total)) : 0;
  return {
    billed: r2(billed), recorded: r2(recorded), refundShare: r2(refundShare), otherChannelsBilled: r2(allBilled - billed),
    labels: mine.reduce((a, c) => a + num(c.labels), 0), recordedLabels: mine.reduce((a, c) => a + num(c.recordedLabels), 0),
    adjustment: inv.partial ? 0 : r2(billed - recorded - refundShare),
  };
}

export function monthDiffs(invoices: (Pick<HubInvoice, "total" | "refund" | "unmatched" | "partial" | "byChannel"> & { month: string })[]): MonthDiff[] {
  const by = new Map<string, MonthDiff>();
  for (const inv of invoices) {
    const m = by.get(inv.month) ?? { month: inv.month, invoices: 0, partialInvoices: 0, billed: 0, recorded: 0, labels: 0, recordedLabels: 0, refundShare: 0, unmatched: 0, adjustment: 0, otherChannelsBilled: 0 };
    const d = invoiceDiff(inv);
    m.invoices++; if (inv.partial) m.partialInvoices++;
    m.billed = r2(m.billed + d.billed); m.recorded = r2(m.recorded + d.recorded); m.refundShare = r2(m.refundShare + d.refundShare);
    m.labels += d.labels; m.recordedLabels += d.recordedLabels; m.unmatched = r2(m.unmatched + num(inv.unmatched));
    m.adjustment = r2(m.adjustment + d.adjustment); m.otherChannelsBilled = r2(m.otherChannelsBilled + d.otherChannelsBilled);
    by.set(inv.month, m);
  }
  return [...by.values()].sort((a, b) => b.month.localeCompare(a.month));
}

/** Split an amount over orders by label cost; the shares add up to the amount exactly (to the cent). */
export function spread(amount: number, orders: { id: string; cost: number }[]): { id: string; amount: number }[] {
  const total = orders.reduce((a, o) => a + o.cost, 0);
  if (!total || !amount) return [];
  const out = orders.map((o) => ({ id: o.id, amount: Math.round((amount * o.cost / total) * 10000) / 10000 }));
  const drift = Math.round((amount - out.reduce((a, o) => a + o.amount, 0)) * 10000) / 10000;
  if (drift && out.length) {
    const big = out.reduce((a, o, i) => (orders[i].cost > orders[a].cost ? i : a), 0);
    out[big].amount = Math.round((out[big].amount + drift) * 10000) / 10000;
  }
  return out;
}

const day = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);

/** Load the invoices billed in [from, to] (YYYY-MM-DD) in 92-day calls; drop ones FBM no longer has. */
export async function syncInvoices(from: string, to: string): Promise<{ invoices: number; removed: number }> {
  let count = 0, removed = 0;
  for (let a = from; a <= to; a = addDayKey(a, 92)) {
    const b = addDayKey(a, 91) < to ? addDayKey(a, 91) : to;
    const rows = await hubShippingInvoices(a, b);
    for (const r of rows) {
      const month = r.month || (r.invoiceDate ?? r.periodFrom ?? a).slice(0, 7);
      const data = {
        source: r.source, invoiceNumber: r.invoiceNumber, invoiceDate: day(r.invoiceDate), periodFrom: day(r.periodFrom), periodTo: day(r.periodTo),
        month, total: r.total, refund: r.refund, unmatched: r.unmatched, shipments: r.shipments, matched: r.matched, partial: r.partial,
        byChannel: r.byChannel as unknown as Prisma.InputJsonValue, syncedAt: new Date(),
      };
      await prisma.shippingInvoice.upsert({ where: { id: r.id }, create: { id: r.id, ...data }, update: data });
    }
    count += rows.length;
    // FBM's own rule for "in this range": the billed period overlaps it, else the invoice date is inside it.
    const keep = rows.map((r) => r.id);
    removed += await prisma.$executeRaw`
      DELETE FROM "ShippingInvoice"
       WHERE NOT (id = ANY(${keep}::text[]))
         AND CASE WHEN "periodFrom" IS NOT NULL AND "periodTo" IS NOT NULL
                  THEN "periodFrom" <= ${b}::date AND "periodTo" > ${a}::date
                  ELSE "invoiceDate" >= ${a}::date AND "invoiceDate" <= ${b}::date END`;
  }
  return { invoices: count, removed };
}

/** Rebuild every order's share of its month's difference. */
export async function rebuildAdjustments(): Promise<{ months: number; orders: number; total: number }> {
  const inv = await prisma.shippingInvoice.findMany({ select: { month: true, total: true, refund: true, unmatched: true, partial: true, byChannel: true } });
  const months = monthDiffs(inv.map((i) => ({ ...i, total: num(i.total), refund: num(i.refund), unmatched: num(i.unmatched), byChannel: i.byChannel as unknown as HubInvoiceChannel[] })));
  let orders = 0, total = 0;
  await prisma.shippingAdjustment.deleteMany({ where: { month: { notIn: months.map((m) => m.month) } } });
  for (const m of months) {
    const labelled = await prisma.$queryRaw<{ id: string; cost: unknown }[]>`
      SELECT id, "shippingCost" cost FROM "Order"
       WHERE NOT test AND "cancelledAt" IS NULL AND "shippingCost" > 0 AND "shippingSource" IN (${Prisma.join(LABEL_SOURCES)})
         AND to_char(("processedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM') = ${m.month}`;
    const shares = spread(m.adjustment, labelled.map((o) => ({ id: o.id, cost: num(o.cost) })));
    await prisma.$transaction([
      prisma.shippingAdjustment.deleteMany({ where: { month: m.month } }),
      prisma.shippingAdjustment.createMany({ data: shares.map((s) => ({ orderId: s.id, month: m.month, amount: s.amount })), skipDuplicates: true }),
    ]);
    orders += shares.length; total = r2(total + (shares.length ? m.adjustment : 0));
  }
  return { months: months.length, orders, total };
}

/** The hourly job: 24 months the first time, then the last 4 months (invoices arrive weeks after the labels). */
export async function runFbmInvoices() {
  const loaded = await prisma.setting.findUnique({ where: { key: "fbm_invoices_loaded" } });
  const to = todayKey();
  const s = await syncInvoices(addDayKey(to, loaded ? -120 : -730), to);
  if (!loaded) await prisma.setting.create({ data: { key: "fbm_invoices_loaded", value: true } });
  const a = await rebuildAdjustments();
  return { ...s, ...a, ...(loaded ? {} : { history: "24 months loaded" }) };
}

/** Month-by-month comparison for the Costs page. */
export async function invoiceMonths(): Promise<MonthDiff[]> {
  const inv = await prisma.shippingInvoice.findMany({ select: { month: true, total: true, refund: true, unmatched: true, partial: true, byChannel: true } });
  return monthDiffs(inv.map((i) => ({ ...i, total: num(i.total), refund: num(i.refund), unmatched: num(i.unmatched), byChannel: i.byChannel as unknown as HubInvoiceChannel[] })));
}
