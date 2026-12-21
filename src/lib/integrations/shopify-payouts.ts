// Shopify Payments payout ledger -> what Shopify really kept from each order.
//
// Most orders carry their fee on the order's own transactions (read with the order). Shop Pay Installments orders
// don't: Shopify takes that fee in the payout ledger only. The ledger has every charge's fee, so it is read here
// (scope read_shopify_payments_accounts), one line per PayoutTxn, and Order.payoutFees = the sum of an order's fees.
// applyCosts then uses payoutFees as the order's payment fee. Without the permission this does nothing.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { shopifyGql } from "./shopify";

const KEY = "payout_fees_cursor";
const START = "2024-04-01T00:00:00Z"; // the store's first orders
const BACK_MS = 3 * 86_400_000; // re-read the last 3 days of each pass: lines can arrive a little after their date

type Node = { id: string; type: string; test: boolean; transactionDate: string; amount: { amount: string }; fee: { amount: string }; associatedOrder: { id: string } | null };

export const needsPermission = (e: unknown) => /access denied|read_shopify_payments/i.test(String((e as Error)?.message ?? e));

/** Shopify's order gid -> our order id. */
const orderIdOf = (gid: string) => gid.split("/").pop()!;

export async function syncPayoutFees(opts: { budgetMs?: number } = {}) {
  const stop = Date.now() + (opts.budgetMs ?? 5 * 60_000);
  const cur = (await prisma.setting.findUnique({ where: { key: KEY } }))?.value;
  let since = typeof cur === "string" ? new Date(Math.max(new Date(cur).getTime() - BACK_MS, new Date(START).getTime())) : new Date(START);
  let read = 0, orders = 0, after: string | null = null, last = since;
  const touched = new Set<string>();
  try {
    while (Date.now() < stop) {
      const d: { shopifyPaymentsAccount: { balanceTransactions: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } } | null } = await shopifyGql(
        `query($q:String!,$after:String){ shopifyPaymentsAccount { balanceTransactions(first: 100, after: $after, query: $q, sortKey: PROCESSED_AT, hideTransfers: true) {
          pageInfo { hasNextPage endCursor } nodes { id type test transactionDate amount { amount } fee { amount } associatedOrder { id } } } } }`,
        { q: `processed_at:>='${since.toISOString()}'`, after });
      const page = d.shopifyPaymentsAccount?.balanceTransactions;
      if (!page) return { payoutFees: "no Shopify Payments account" };
      const rows = page.nodes.filter((x) => x.associatedOrder && !x.test);
      for (const x of rows) {
        const data = { orderId: orderIdOf(x.associatedOrder!.id), type: x.type, amount: Number(x.amount.amount), fee: Number(x.fee.amount), at: new Date(x.transactionDate) };
        await prisma.payoutTxn.upsert({ where: { id: x.id }, create: { id: x.id, ...data }, update: data });
        touched.add(data.orderId);
      }
      read += page.nodes.length;
      if (page.nodes.length) last = new Date(page.nodes[page.nodes.length - 1].transactionDate);
      if (!page.pageInfo.hasNextPage) { last = new Date(); break; }
      after = page.pageInfo.endCursor;
      // Long histories: move the window on every 2,000 lines so a pass cut short by the budget resumes from there.
      if (read % 2000 === 0) { since = last; after = null; await save(last); }
    }
  } catch (e) {
    if (needsPermission(e)) return { payoutFees: "needs Shopify permission read_shopify_payments_accounts" };
    throw e;
  } finally {
    orders = await total([...touched]);
  }
  await save(last);
  return { payoutFees: "ok", read, orders };
}

async function save(at: Date) {
  const value = at.toISOString();
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

/** Order.payoutFees = the sum of the order's ledger fees, for the orders given. */
async function total(ids: string[]) {
  let n = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    n += await prisma.$executeRaw`
      UPDATE "Order" o SET "payoutFees" = t.fee FROM (SELECT "orderId", SUM(fee) fee FROM "PayoutTxn" WHERE "orderId" IN (${Prisma.join(part)}) GROUP BY 1) t
       WHERE o.id = t."orderId" AND o."payoutFees" IS DISTINCT FROM t.fee`;
  }
  return n;
}
