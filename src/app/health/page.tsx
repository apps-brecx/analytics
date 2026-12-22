import { PageTitle } from "@/components/PageTitle";
import { DATA_TABS, PageTabs } from "@/components/ui/PageTabs";
import { getFilters } from "@/lib/filters";
import { DataTable, TableNote } from "@/components/ui/DataTable";
import { Shell, ago } from "@/components/Shell";
import { BarList } from "@/components/charts/Bars";
import { ServerColumns } from "@/components/charts/ServerColumns";
import { prisma } from "@/lib/db";
import { fmt } from "@/lib/format";
import { HUMAN } from "@/lib/site/common";
import type { Check, CheckRun } from "@/lib/verify";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmtMonthDayHour, fmtDay } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

/** Plain names for the tracking's event codes. */
const EVENT_NAMES: Record<string, string> = {
  page_view: "Page viewed", page_hidden: "Left the page or switched tabs", scroll: "Scrolled", click: "Clicked", web_vitals: "Page speed measured",
  product_viewed: "Product viewed", add_to_cart: "Added to cart", ck_page: "Checkout step", search_submitted: "Searched", dead_click: "Dead click",
  js_error: "Script error", rage_click: "Rage click", checkout_started: "Started checkout", checkout_completed: "Purchased",
};

export default async function Health({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const since48 = new Date(Date.now() - 48 * 3600_000);
  const since7 = new Date(Date.now() - 7 * 86_400_000);
  const [hourly, types, coverage, devices, sessCompare, botShare, checksRow] = await Promise.all([
    prisma.$queryRaw<{ hour: string; n: number }[]>`SELECT to_char(date_trunc('hour', (ts AT TIME ZONE 'UTC') AT TIME ZONE 'America/New_York'), 'MM-DD HH24:00') AS hour, COUNT(*)::int n FROM "Event" WHERE ts >= ${since48} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ type: string; n: number }[]>`SELECT type, COUNT(*)::int n FROM "Event" WHERE ts >= ${since7} GROUP BY 1 ORDER BY 2 DESC`,
    prisma.$queryRaw<{ total: number; matched: number }[]>`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE "visitorId" IS NOT NULL)::int matched FROM "Order" WHERE "channelKey" = 'online_store' AND NOT test AND "processedAt" >= ${since7}`,
    prisma.$queryRaw<{ device: string; browser: string; n: number }[]>`SELECT device, browser, COUNT(*)::int n FROM "WebSession" s WHERE "startedAt" >= ${since7} AND ${HUMAN} GROUP BY 1,2 ORDER BY 3 DESC LIMIT 12`,
    prisma.setting.findUnique({ where: { key: "shopify_sessions" } }),
    prisma.$queryRaw<{ bots: number; all: number }[]>`SELECT COUNT(*) FILTER (WHERE NOT (${HUMAN}))::int bots, COUNT(*)::int "all" FROM "WebSession" s WHERE "startedAt" >= ${since7}`,
    prisma.setting.findUnique({ where: { key: "data_checks" } }),
  ]);
  const run = (checksRow?.value ?? null) as CheckRun | null;
  const areas = [...new Set((run?.checks ?? []).map((c) => c.area))];
  const show = (c: Check, v: number) => (c.unit === "money" ? v.toLocaleString("en-US", { style: "currency", currency: "USD" }) : c.unit === "pct" ? `${Math.round(v * 100)}%` : Math.round(v).toLocaleString("en-US"));
  const cov = coverage[0]?.total ? coverage[0].matched / coverage[0].total : null;
  const shop = (sessCompare?.value ?? []) as { day: string; sessions: number }[];
  const ours = await prisma.$queryRaw<{ day: string; n: number }[]>`SELECT to_char(("startedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/New_York', 'YYYY-MM-DD') AS day, COUNT(*)::int n FROM "WebSession" s WHERE "startedAt" >= ${since7} AND ${HUMAN} GROUP BY 1 ORDER BY 1`;

  return (
    <Shell path="/health" sp={searchParams}>
      <PageTitle>Data quality</PageTitle>
      <PageTabs f={f} active="/health" tabs={DATA_TABS} label="Data quality" />

      <div className="kpis grid-cols-2 md:grid-cols-4">
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">Orders tied to a visit (7 days)</span><InfoTip corner term="orderMatch" /></div><div className={`text-2xl font-semibold ${cov != null && cov < 0.9 ? "text-[var(--bad-text)]" : ""}`}>{cov == null ? "–" : fmt(cov, "pct")}</div><div className="muted text-xs">Target: above 90%</div></div>
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">Events in the last 48 hours</span><InfoTip corner term="eventsReceived" /></div><div className="text-2xl font-semibold">{hourly.reduce((a, h) => a + h.n, 0).toLocaleString()}</div></div>
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">Bot visits removed (7 days)</span><InfoTip corner term="botsRemoved" /></div><div className="text-2xl font-semibold">{botShare[0]?.all ? fmt(botShare[0].bots / botShare[0].all, "pct") : "–"}</div></div>
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">Last event</span><InfoTip corner term="lastEvent" /></div><div className="text-2xl font-semibold">{hourly.length ? fmtMonthDayHour(hourly[hourly.length - 1].hour) : "none yet"}</div></div>
      </div>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-1">Checked against the source</h2>
        <details className="note-fold mb-2 text-xs text-[var(--text-secondary)]"><summary>What gets checked every hour</summary><p className="mt-1">Every hour the dashboard&apos;s numbers are compared with figures asked for separately from each source: the Home sales cards by month and sales by channel against Shopify&apos;s sales report, 25 random orders field by field against Shopify, the Products and Customers pages against Shopify, Meta by account and month and 20 random ads, Klaviyo campaigns (once a day), Inventory Hub&apos;s cost for every order of the last 7 days and every SKU, and 15 random orders&apos; label cost against Veeqo. It also checks our own pages: with no sales channel picked every page must show no sales; the same figure on two pages (Home chart and cards, Customers, Attribution, Live now) must be the same number; recent website orders&apos; &quot;Nth order&quot; and landing page against Shopify; and whether tracking is working (our line on the live theme, events against a usual hour, share of visits recorded, visits against Shopify&apos;s sessions, website orders matched to a visit). When a figure doesn&apos;t match, the records behind it are read again from the source (orders from Shopify, ads from Meta, costs from Inventory Hub) and the check runs again. Money must match to the cent (Meta and Klaviyo purchase claims within 2%, because they keep adding late conversions).{run ? ` Last checked ${ago(new Date(run.ranAt))}.` : ""}</p></details>
        {run?.connections && (
          <DataTable className="mb-3">
            <thead><tr><th>Connection</th><th>Works</th><th>Detail</th></tr></thead>
            <tbody>{run.connections.map((c) => <tr key={c.name}><td>{c.name}</td><td className={c.ok ? "" : "text-[var(--bad-text)]"}>{c.ok ? "✓" : "✕"}</td><td className="muted">{c.detail}</td></tr>)}</tbody>
          </DataTable>
        )}
        {!run && <p className="muted text-sm">No check has run yet.</p>}
        {run?.note && <p className="mb-2 text-sm text-[var(--bad-text)]">{run.note}</p>}
        {run?.repairs && run.repairs.length > 0 && (
          <div className="mb-3 text-sm"><p className="font-medium">Corrected from the source in this run, then checked again:</p>
            <ul className="ml-5 list-disc">{run.repairs.map((r, i) => <li key={i}>{r}</li>)}</ul></div>
        )}
        {run && Object.entries(run.errors).map(([k, v]) => <p key={k} className="mb-2 text-sm text-[var(--bad-text)]">Could not check {k}: {v}</p>)}
        {run && areas.length > 0 && (
          <DataTable>
            <thead><tr><th>Source</th><th>Result</th><th>Figure</th><th>Period</th><th className="num">Dashboard</th><th className="num">Source</th><th className="num">Difference</th></tr></thead>
            <tbody>
              {areas.map((a) => {
                const all = run.checks.filter((c) => c.area === a), off = all.filter((c) => !c.ok);
                return [
                  <tr key={a}><td className="font-medium">{a}</td><td className={off.length ? "text-[var(--bad-text)]" : ""}>{off.length ? `✕ ${off.length} of ${all.length} figures differ` : `✓ all ${all.length} figures match`}</td><td colSpan={5} className="muted text-xs">{run.areas?.[a] ?? ""}</td></tr>,
                  ...off.slice(0, 40).map((c, i) => (
                    <tr key={`${a}-${i}`}><td /><td /><td>{c.label}</td><td>{c.period}</td><td className="num">{show(c, c.ours)}</td><td className="num">{show(c, c.theirs)}</td><td className="num text-[var(--bad-text)]">{show(c, c.ours - c.theirs)}</td></tr>
                  )),
                ];
              })}
            </tbody>
          </DataTable>
        )}
      </section>

      <section className="card p-4">
        <h2 className="section mb-2">Pixel events per hour (last 48 hours, Eastern)</h2>
        {hourly.length ? <ServerColumns ariaLabel="Pixel events per hour" height={180} labels="max" ticks={6} format="int" items={hourly.map((h) => ({ key: h.hour, label: fmtMonthDayHour(h.hour), tick: h.hour.slice(6), value: h.n }))} /> : <p className="muted text-sm">No events yet. Install steps are on Connections.</p>}
      </section>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Our sessions vs Shopify&apos;s</h2>
          <DataTable>
            <thead><tr><th>Day</th><th className="num">Our pixel</th><th className="num">Shopify</th><th className="num">Gap</th></tr></thead>
            <tbody>
              {ours.map((o) => { const s = shop.find((x) => x.day === o.day)?.sessions; return <tr key={o.day}><td>{fmtDay(o.day, false)}</td><td className="num">{o.n.toLocaleString()}</td><td className="num">{s?.toLocaleString() ?? "–"}</td><td className="num">{s ? fmt(o.n / s - 1, "pct") : "–"}</td></tr>; })}
            </tbody>
          </DataTable>
          <TableNote>Our count leaves out known bots and one-page visits from unrecognised browsers that never scrolled or clicked (scrapers). Shopify filters bots its own way and also misses visitors who block its tracking, so the two never match exactly; within about 15% is expected.</TableNote>
        </section>
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Event types (7 days)</h2>
          <BarList ariaLabel="Event types in the last 7 days" head="Event" cols={["Events"]} widths={["4.5rem"]} items={types.map((t) => ({ key: t.type, label: EVENT_NAMES[t.type] ?? t.type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), value: t.n, cells: [t.n.toLocaleString()] }))} />
        </section>
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Devices and browsers (7 days)</h2>
          <BarList ariaLabel="Devices and browsers in the last 7 days" head="Device · browser" cols={["Visits"]} widths={["4.5rem"]} items={devices.map((d) => ({ key: d.device + d.browser, label: `${d.device ? d.device[0].toUpperCase() + d.device.slice(1) : "Unknown"} · ${d.browser}`, value: d.n, cells: [d.n.toLocaleString()] }))} />
        </section>
      </div>

    </Shell>
  );
}
