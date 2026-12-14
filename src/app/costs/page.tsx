import { Shell } from "@/components/Shell";
import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { utcBounds } from "@/lib/tz";
import { fmt } from "@/lib/format";
import { addExpense, addManualSpend, deleteExpense, deleteManualSpend, setManualCost } from "@/app/actions/costs";
import { channelLabel, MARKETING_CHANNELS } from "@/lib/channels";
import { Prisma } from "@prisma/client";
import { DateField } from "@/components/ui/DatePickers";
import { Select } from "@/components/ui/Select";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

const CATEGORIES = ["payroll", "software", "rent", "fees", "shipping", "packaging", "marketing", "other"];
const KIND_LABEL: Record<string, string> = {
  fixed_monthly: "Fixed per month", one_time: "One-time", pct_revenue: "% of net sales", per_order: "Per order", per_item: "Per item",
  payment_pct: "Payment fee % (+ fixed)", shipping_per_order: "Shipping per order (when no label cost)",
};

export default async function Costs({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const b = utcBounds(f.range);
  const ch = f.channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(f.channels)})` : Prisma.sql`AND false`;
  const [skus, rules, spends, hub] = await Promise.all([
    prisma.$queryRaw<{ sku: string | null; title: string; units: number; revenue: unknown; cost: unknown; uncosted: number }[]>`
      SELECT l.sku, MIN(l.title) title, SUM(l.quantity)::int units, SUM(l.price * l.quantity - l.discount) revenue,
             SUM(l."unitCost" * l.quantity) cost, COUNT(*) FILTER (WHERE l."unitCost" IS NULL AND l.price > 0)::int uncosted
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
       WHERE NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} ${ch}
       GROUP BY l.sku ORDER BY 4 DESC NULLS LAST LIMIT 300`,
    prisma.expenseRule.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.manualSpend.findMany({ orderBy: { date: "desc" }, take: 50 }),
    prisma.syncStatus.findUnique({ where: { source: "inventory-hub" } }),
  ]);
  const latest = await prisma.unitCost.findMany({ where: { sku: { in: skus.map((s) => (s.sku ?? "").toLowerCase()) } }, orderBy: { effectiveFrom: "desc" } });
  const costOf = new Map<string, (typeof latest)[number]>();
  for (const c of latest) { const prev = costOf.get(c.sku); if (!prev || (c.effectiveFrom.getTime() === prev.effectiveFrom.getTime() && c.source === "manual")) costOf.set(c.sku, c); }
  const missing = skus.filter((s) => s.uncosted > 0);

  return (
    <Shell path="/costs" sp={searchParams}>
      <h1 className="page">Costs</h1>
      <p className="muted text-sm">Unit costs come from Inventory Hub every hour{hub?.ranAt ? ` (last pull ${hub.ranAt.toISOString().slice(0, 16).replace("T", " ")} UTC)` : " (not connected yet)"}. Change a cost in Inventory Hub so the P&amp;L and this dashboard stay the same; use an override here only for edge cases like free gifts.</p>

      {missing.length > 0 && (
        <section className="card border-l-4 p-4" style={{ borderLeftColor: "#fbb315" }}>
          <h2 className="section mb-1">⚠ {missing.length} SKU{missing.length > 1 ? "s" : ""} sold without a cost</h2>
          <p className="text-sm">Their profit is overstated until Inventory Hub (or an override below) has a cost: {missing.slice(0, 12).map((s) => s.sku ?? "(no SKU)").join(", ")}{missing.length > 12 ? "…" : ""}</p>
        </section>
      )}

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">COGS by SKU ({f.range.from} to {f.range.to}, selected channels)</h2>
        <table className="data">
          <thead><tr><th>SKU</th><th>Product</th><th className="num">Units</th><th className="num">Revenue</th><th className="num">Unit cost now</th><th>Source</th><th className="num">COGS</th><th className="num">Margin</th><th>Override</th></tr></thead>
          <tbody>
            {skus.map((s) => {
              const c = costOf.get((s.sku ?? "").toLowerCase());
              const rev = Number(s.revenue ?? 0), cogs = Number(s.cost ?? 0);
              return (
                <tr key={s.sku ?? s.title}>
                  <td className="font-mono text-xs">{s.sku ?? "–"}</td>
                  <td className="max-w-[260px] truncate">{s.title}</td>
                  <td className="num">{s.units}</td>
                  <td className="num">{fmt(rev, "money")}</td>
                  <td className="num">{c ? fmt(Number(c.cost), "money") : <span className="text-[var(--bad-text)]">missing</span>}</td>
                  <td className="muted text-xs">{c ? `${c.source === "manual" ? "Override" : "Inventory Hub"} from ${c.effectiveFrom.toISOString().slice(0, 10)}` : ""}</td>
                  <td className="num">{fmt(cogs, "money")}</td>
                  <td className="num">{rev && cogs ? fmt(1 - cogs / rev, "pct") : "–"}</td>
                  <td>
                    {s.sku && (
                      <form action={setManualCost} className="flex gap-1">
                        <input type="hidden" name="sku" value={s.sku} />
                        <input name="cost" type="number" step="0.0001" min="0" placeholder="$" className="input w-20" aria-label={`Override cost for ${s.sku}`} />
                        <DateField name="from" today={f.today} className="w-36" ariaLabel={`Effective from, for ${s.sku}`} placeholder="From today" />
                        <button className="btn">Save</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card p-4">
        <h2 className="section mb-2">Expenses and cost rules</h2>
        <table className="data mb-3">
          <thead><tr><th>Name</th><th>Type</th><th>Category</th><th className="num">Amount</th><th>Channels</th><th>From</th><th>To</th><th></th></tr></thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td>{KIND_LABEL[r.kind] ?? r.kind}{r.gateway ? ` (${r.gateway})` : ""}</td><td>{r.category}</td>
                <td className="num">{r.kind.endsWith("pct") || r.kind === "pct_revenue" ? `${Number(r.amount)}%${Number(r.fixedAdd) ? ` + ${fmt(Number(r.fixedAdd), "money")}` : ""}` : fmt(Number(r.amount), "money")}</td>
                <td className="text-xs">{r.channelKeys.length ? r.channelKeys.join(", ") : "All"}</td>
                <td>{r.startDate.toISOString().slice(0, 10)}</td><td>{r.endDate?.toISOString().slice(0, 10) ?? "–"}</td>
                <td><form action={deleteExpense}><input type="hidden" name="id" value={r.id} /><button className="text-xs underline">Delete</button></form></td>
              </tr>
            ))}
            {!rules.length && <tr><td colSpan={8} className="muted">No expenses yet.</td></tr>}
          </tbody>
        </table>
        <form action={addExpense} className="flex flex-wrap items-end gap-2 text-sm">
          <input name="name" required placeholder="Name, e.g. Payroll" className="input" />
          <Select name="kind" ariaLabel="Type of cost" wide options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} />
          <Select name="category" ariaLabel="Category" prefix="Category" options={CATEGORIES.map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) }))} />
          <input name="amount" required type="number" step="0.0001" placeholder="Amount or %" className="input w-32" />
          <input name="fixedAdd" type="number" step="0.01" placeholder="+ fixed $ (fees)" className="input w-32" />
          <input name="gateway" placeholder="Gateway (fees), e.g. paypal" className="input w-44" />
          <input name="channels" placeholder="Channel keys (blank = all)" className="input w-48" />
          <DateField name="startDate" today={f.today} ariaLabel="Starts on" placeholder="Starts today" />
          <DateField name="endDate" today={f.today} ariaLabel="Ends on" placeholder="No end date" />
          <button className="btn btn-primary">Add</button>
        </form>
      </section>

      <section className="card p-4">
        <h2 className="section mb-2">Marketing spend without an API (influencer fees, podcasts)</h2>
        <table className="data mb-3">
          <thead><tr><th>Date</th><th>Channel</th><th>What</th><th className="num">Amount</th><th></th></tr></thead>
          <tbody>
            {spends.map((s) => (
              <tr key={s.id}><td>{s.date.toISOString().slice(0, 10)}</td><td>{channelLabel(s.channel)}</td><td>{s.label}</td><td className="num">{fmt(Number(s.amount), "money")}</td>
                <td><form action={deleteManualSpend}><input type="hidden" name="id" value={s.id} /><button className="text-xs underline">Delete</button></form></td></tr>
            ))}
            {!spends.length && <tr><td colSpan={5} className="muted">None yet.</td></tr>}
          </tbody>
        </table>
        <form action={addManualSpend} className="flex flex-wrap items-end gap-2 text-sm">
          <DateField name="date" today={f.today} required ariaLabel="Date of the spend" />
          <Select name="channel" ariaLabel="Channel" options={Object.entries(MARKETING_CHANNELS).filter(([, v]) => !v.platform || v.platform === null).map(([k, v]) => ({ value: k, label: v.label }))} />
          <input name="label" placeholder="e.g. @creator flat fee" className="input" />
          <input name="amount" type="number" step="0.01" required placeholder="$" className="input w-28" />
          <button className="btn btn-primary">Add</button>
        </form>
      </section>
    </Shell>
  );
}
