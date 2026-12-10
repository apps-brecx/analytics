import { Shell, ago } from "@/components/Shell";
import { BarChart } from "@/components/BarChart";
import { prisma } from "@/lib/db";
import { fmt } from "@/lib/format";
import { JOBS } from "@/lib/jobs";
import { CADENCE } from "@/lib/live/cadence";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function Health({ searchParams }: { searchParams: SP }) {
  const since48 = new Date(Date.now() - 48 * 3600_000);
  const since7 = new Date(Date.now() - 7 * 86_400_000);
  const [statuses, hourly, types, coverage, devices, sessCompare, botShare] = await Promise.all([
    prisma.syncStatus.findMany({ orderBy: { source: "asc" } }),
    prisma.$queryRaw<{ hour: string; n: number }[]>`SELECT to_char(date_trunc('hour', (ts AT TIME ZONE 'UTC') AT TIME ZONE 'America/New_York'), 'MM-DD HH24:00') AS hour, COUNT(*)::int n FROM "Event" WHERE ts >= ${since48} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ type: string; n: number }[]>`SELECT type, COUNT(*)::int n FROM "Event" WHERE ts >= ${since7} GROUP BY 1 ORDER BY 2 DESC`,
    prisma.$queryRaw<{ total: number; matched: number }[]>`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE "visitorId" IS NOT NULL)::int matched FROM "Order" WHERE "channelKey" = 'online_store' AND NOT test AND "processedAt" >= ${since7}`,
    prisma.$queryRaw<{ device: string; browser: string; n: number }[]>`SELECT device, browser, COUNT(*)::int n FROM "WebSession" WHERE "startedAt" >= ${since7} AND NOT "isBot" GROUP BY 1,2 ORDER BY 3 DESC LIMIT 12`,
    prisma.setting.findUnique({ where: { key: "shopify_sessions" } }),
    prisma.$queryRaw<{ bots: number; all: number }[]>`SELECT COUNT(*) FILTER (WHERE "isBot")::int bots, COUNT(*)::int "all" FROM "WebSession" WHERE "startedAt" >= ${since7}`,
  ]);
  const cov = coverage[0]?.total ? coverage[0].matched / coverage[0].total : null;
  const shop = (sessCompare?.value ?? []) as { day: string; sessions: number }[];
  const ours = await prisma.$queryRaw<{ day: string; n: number }[]>`SELECT to_char(("startedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/New_York', 'YYYY-MM-DD') AS day, COUNT(*)::int n FROM "WebSession" WHERE "startedAt" >= ${since7} AND NOT "isBot" GROUP BY 1 ORDER BY 1`;
  const origin = process.env.PIXEL_PUBLIC_ORIGIN || "https://t.syruvia.com";

  return (
    <Shell path="/health" sp={searchParams}>
      <h1 className="page">Data health</h1>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="card p-4"><div className="muted text-xs">Orders matched to a tracked visitor (7 days, Online Store)</div><div className={`text-2xl font-semibold ${cov != null && cov < 0.9 ? "text-[var(--bad-text)]" : ""}`}>{cov == null ? "–" : fmt(cov, "pct")}</div><div className="muted text-xs">Target: above 90%</div></div>
        <div className="card p-4"><div className="muted text-xs">Events in the last 48 hours</div><div className="text-2xl font-semibold">{hourly.reduce((a, h) => a + h.n, 0).toLocaleString()}</div></div>
        <div className="card p-4"><div className="muted text-xs">Bot sessions removed (7 days)</div><div className="text-2xl font-semibold">{botShare[0]?.all ? fmt(botShare[0].bots / botShare[0].all, "pct") : "–"}</div></div>
        <div className="card p-4"><div className="muted text-xs">Last event</div><div className="text-2xl font-semibold">{hourly.length ? hourly[hourly.length - 1].hour : "none yet"}</div></div>
      </div>

      <section className="card p-4">
        <h2 className="section mb-2">Pixel events per hour (last 48 hours, Eastern)</h2>
        {hourly.length ? <BarChart data={hourly} x="hour" y="n" label="Events" /> : <p className="muted text-sm">No events yet. Install the pixel (below).</p>}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Integrations</h2>
          <table className="data">
            <thead><tr><th>Source</th><th>Last run</th><th>Status</th><th className="num">Rows</th></tr></thead>
            <tbody>
              {statuses.map((s) => (
                <tr key={s.source}><td>{s.source}</td><td>{s.ranAt ? ago(s.ranAt) : "never"}</td><td className={s.ok ? "" : "text-[var(--bad-text)]"}>{s.ok ? "✓ OK" : `✕ ${s.message?.slice(0, 120)}`}</td><td className="num">{s.rows}</td></tr>
              ))}
              {!statuses.length && <tr><td colSpan={4} className="muted">Nothing has run yet.</td></tr>}
            </tbody>
          </table>
          <h3 className="mt-4 mb-1 text-sm font-medium">How live each source is</h3>
          <table className="data">
            <tbody>
              {CADENCE.map((c) => <tr key={c.source}><td className="whitespace-nowrap align-top">{c.label}</td><td className="muted">{c.how}</td></tr>)}
            </tbody>
          </table>
          <p className="muted mt-2 text-xs">Scheduled jobs behind the live sync: {Object.entries(JOBS).map(([k, v]) => `${k} (${v.every})`).join(" · ")}</p>
        </section>
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Our sessions vs Shopify&apos;s</h2>
          <table className="data">
            <thead><tr><th>Day</th><th className="num">Our pixel</th><th className="num">Shopify</th><th className="num">Gap</th></tr></thead>
            <tbody>
              {ours.map((o) => { const s = shop.find((x) => x.day === o.day)?.sessions; return <tr key={o.day}><td>{o.day}</td><td className="num">{o.n.toLocaleString()}</td><td className="num">{s?.toLocaleString() ?? "–"}</td><td className="num">{s ? fmt(o.n / s - 1, "pct") : "–"}</td></tr>; })}
            </tbody>
          </table>
          <p className="muted mt-2 text-xs">Shopify counts bots and app previews differently; a gap under 10% is normal.</p>
        </section>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Event types (7 days)</h2>
          <table className="data"><tbody>{types.map((t) => <tr key={t.type}><td>{t.type}</td><td className="num">{t.n.toLocaleString()}</td></tr>)}</tbody></table>
        </section>
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Devices and browsers (7 days)</h2>
          <table className="data"><tbody>{devices.map((d) => <tr key={d.device + d.browser}><td>{d.device}</td><td>{d.browser}</td><td className="num">{d.n.toLocaleString()}</td></tr>)}</tbody></table>
        </section>
      </div>

      <section className="card space-y-3 p-4 text-sm">
        <h2 className="section">Install</h2>
        <p><b>1. Storefront:</b> add this line to <code>layout/theme.liquid</code> just before <code>&lt;/head&gt;</code>:</p>
        <pre className="overflow-x-auto rounded bg-[var(--grid)] p-2 text-xs">{`<script src="${origin}/p.js" async></script>`}</pre>
        <p><b>2. Checkout:</b> Shopify admin, Settings, Customer events, Add custom pixel &quot;Syruvia Analytics&quot;, paste the code from <a className="underline" href="/checkout-pixel.js" target="_blank" rel="noopener">checkout-pixel.js</a>, save and connect.</p>
        <p><b>3. DNS:</b> a CNAME record <code>t.syruvia.com</code> pointing to the collector service on Render.</p>
      </section>
    </Shell>
  );
}
