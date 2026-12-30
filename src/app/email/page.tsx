import { PageHead } from "@/components/ui/PageHead";
import { DataTable } from "@/components/ui/DataTable";
import { Prisma } from "@prisma/client";
import { channelHref, emailCampaignName, sourceHref } from "@/lib/marketing-links";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { vs } from "@/components/Card";
import { TrendChart } from "@/components/TrendChart";
import { getFilters, qs } from "@/lib/filters";
import { attributedByChannel, storeAgg } from "@/lib/metrics";
import { byModel } from "@/lib/attribution";
import { prisma } from "@/lib/db";
import { dayCut, groupCut } from "@/lib/day-cut";
import { eachDay, todayKey, utcBounds, STORE_TZ } from "@/lib/tz";
import { emailCountsOnly } from "@/lib/overview";
import { fmt } from "@/lib/format";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmtDay } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const n = (v: unknown) => (v == null ? 0 : Number(v));

export default async function Email({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const dateWhere = { gte: new Date(f.range.from), lte: new Date(f.range.to) };
  const b = utcBounds(f.range);
  const ch = f.channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(f.channels)})` : Prisma.sql`AND false`;
  const [byItem, daily, credited, attr, store, sync] = await Promise.all([
    prisma.emailStatDaily.groupBy({ by: ["kind", "externalId", "name", "channel"], where: { date: dateWhere }, _sum: { recipients: true, opens: true, clicks: true, unsubscribes: true, platOrders: true, platRevenue: true }, _min: { date: true } }),
    prisma.emailStatDaily.groupBy({ by: ["date"], where: { date: dateWhere }, _sum: { platRevenue: true } }),
    prisma.$queryRaw<{ day: string; revenue: unknown }[]>`
      SELECT to_char((o."processedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM-DD') AS day, SUM(c.revenue) revenue
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = ${f.model} AND c.window = ${f.window} AND c.channel IN ('email','sms') AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch}
       GROUP BY 1`,
    attributedByChannel(f.range, f.channels, f.model, f.window),
    storeAgg(f.range, f.channels),
    prisma.syncStatus.findUnique({ where: { source: "klaviyo" } }),
  ]);
  // The same headline figures for the comparison dates.
  const cr = f.compareRange;
  const [pByCh, pAttr, pStore] = cr ? await Promise.all([
    dayCut(cr).then((cut) => groupCut(cr, cut, (date) => prisma.emailStatDaily.groupBy({ by: ["channel"], where: { date }, _sum: { recipients: true, opens: true, clicks: true, unsubscribes: true, platRevenue: true } }), (x) => x.channel, (_, c) => c.share)),
    attributedByChannel(cr, f.channels, f.model, f.window),
    storeAgg(cr, f.channels),
  ]) : [null, null, null];
  const was = (ch: "email" | "sms") => {
    if (!pByCh || !pAttr || !pStore) return null;
    const r = pByCh.find((x) => x.channel === ch)?._sum;
    const rec = n(r?.recipients), hRev = n(pAttr.find((a) => a.channel === ch)?.revenue), net = n(pStore.netSales);
    return { rec, opens: n(r?.opens), clicks: n(r?.clicks), unsubs: n(r?.unsubscribes), kRev: n(r?.platRevenue), hRev, net };
  };

  const sum = (c: "email" | "sms", k: "recipients" | "opens" | "clicks" | "unsubscribes" | "platRevenue" | "platOrders") => byItem.filter((r) => r.channel === c).reduce((s, r) => s + n(r._sum[k]), 0);
  const credit = (c: string) => n(attr.find((a) => a.channel === c)?.revenue);
  const net = n(store.netSales);
  const claim = Object.fromEntries(daily.map((d) => [d.date.toISOString().slice(0, 10), n(d._sum.platRevenue)]));
  const cred = Object.fromEntries(credited.map((d) => [d.day, n(d.revenue)]));
  const chart = eachDay(f.range.from, f.range.to).map((day) => ({ day, claim: Math.round(claim[day] ?? 0), credited: Math.round(cred[day] ?? 0) }));
  const rows = byItem.map((r) => ({ ...r, s: Object.fromEntries(Object.entries(r._sum).map(([k, v]) => [k, n(v)])) as Record<string, number> }));
  const campaigns = rows.filter((r) => r.kind === "campaign").sort((a, z) => +z._min.date! - +a._min.date!);
  const flows = rows.filter((r) => r.kind === "flow").sort((a, z) => z.s.platRevenue - a.s.platRevenue);

  if (!rows.length) {
    return (
      <Shell path="/email" sp={searchParams}>
        <PageHead title={<>Email & SMS</>} />
        <div className="card p-4 text-sm">
          {sync?.ok === false ? <>The Klaviyo sync failed: {sync.message}</> : <>No Klaviyo data for these dates yet. Add a read-only Klaviyo private API key (KLAVIYO_API_KEY) and the sync fills this page every 3 hours.</>}
        </div>
      </Shell>
    );
  }

  return (
    <Shell path="/email" sp={searchParams}>
      <PageHead title={<>Email & SMS</>} sub={<>Klaviyo and Shopify Email · credit by {byModel(f.model)}, {f.window}-day window</>} />

      {(["email", "sms"] as const).map((c) => {
        const rec = sum(c, "recipients"), kRev = sum(c, "platRevenue"), hRev = credit(c), p = was(c);
        const counts = emailCountsOnly(f.range, todayKey(), sum(c, "opens"), rec), recent = "From all recent sends, not only today's";
        return (
          <section key={c} className="space-y-2">
            <h2 className="section">{c === "email" ? "Email" : "SMS"}</h2>
            <div className="kpis grid-cols-2 md:grid-cols-4">
              <Stat label="Sends" v={fmt(rec, "int")} info="sends" vs={vs(rec, p?.rec, "int", { good: "neutral" })} />
              {c === "email" && (counts ? <Stat label="Opened" v={fmt(sum(c, "opens"), "int")} hint={recent} info="openRate" /> : <Stat label="Open rate" v={rec ? fmt(sum(c, "opens") / rec, "pct") : "–"} hint="Apple Mail inflates opens" info="openRate" vs={rec && p?.rec ? vs(sum(c, "opens") / rec, p.opens / p.rec, "pct") : undefined} />)}
              {counts ? <Stat label="Clicked" v={fmt(sum(c, "clicks"), "int")} hint={recent} info="clickRate" /> : <Stat label="Click rate" v={rec ? fmt(sum(c, "clicks") / rec, "pct") : "–"} info="clickRate" vs={rec && p?.rec ? vs(sum(c, "clicks") / rec, p.clicks / p.rec, "pct") : undefined} />}
              {counts ? <Stat label="Unsubscribed" v={fmt(sum(c, "unsubscribes"), "int")} hint={recent} info="unsubRate" /> : <Stat label="Unsubscribe rate" v={rec ? fmt(sum(c, "unsubscribes") / rec, "pct") : "–"} info="unsubRate" vs={rec && p?.rec ? vs(sum(c, "unsubscribes") / rec, p.unsubs / p.rec, "pct", { good: "down" }) : undefined} />}
              <Stat label="Klaviyo says" v={fmt(kRev, "money")} info="klaviyoClaim" vs={vs(kRev, p?.kRev, "money", { good: "neutral" })} />
              <Stat label="We credit" v={fmt(hRev, "money")} hint={kRev && hRev ? `Klaviyo claims ${fmt(kRev / hRev, "ratio")}` : undefined} info="weCredit" vs={vs(hRev, p?.hRev, "money")} />
              <Stat label="Credited per 1,000 sends" v={rec && !counts ? fmt((hRev / rec) * 1000, "money") : "–"} info="creditedPer1000" vs={rec && !counts && p?.rec ? vs((hRev / rec) * 1000, (p.hRev / p.rec) * 1000, "money") : undefined} />
              <Stat label="Share of net sales" v={net ? fmt(hRev / net, "pct") : "–"} info="shareOfNetSales" vs={net && p?.net ? vs(hRev / net, p.hRev / p.net, "pct") : undefined} />
            </div>
          </section>
        );
      })}

      <section className="card p-4">
        <h2 className="section mb-2">Klaviyo&apos;s claim vs what we credit, by day<InfoTip label="Klaviyo's claim vs what we credit" text="Klaviyo claim = Klaviyo's own revenue for each day (campaigns on their send day, flows on the day each message went out). Credited = email + SMS share of real orders by our model, on the order date." /></h2>
        <TrendChart data={chart} series={[{ key: "claim", label: "Klaviyo claim", color: "var(--series-2)" }, { key: "credited", label: "Credited (email + SMS)", color: "var(--series-1)" }]} />
        <p className="muted mt-1 text-xs">Klaviyo counts any order within 5 days of an open or click, so it claims sales other channels drove too.</p>
      </section>

      {[["Campaigns", campaigns], ["Flows", flows]].map(([title, list]) => (
        <section key={title as string} className="card overflow-x-auto p-4">
          <h2 className="section mb-2">{title as string}</h2>
          <DataTable className="wide">
            <thead><tr><th>Name</th><th>Type</th>{title === "Campaigns" && <th>Sent</th>}<th className="num"><InfoTip term="sends" />Sends</th><th className="num"><InfoTip term="openRate" />Open rate</th><th className="num"><InfoTip term="clickRate" />Click rate</th><th className="num"><InfoTip term="unsubRate" />Unsub rate</th><th className="num"><InfoTip term="klaviyoOrders" />Orders (Klaviyo says)</th><th className="num"><InfoTip term="klaviyoRevenue" />Sales (Klaviyo says)</th><th className="num"><InfoTip term="klaviyoPer1000" />Per 1,000 sends</th></tr></thead>
            <tbody>
              {(list as typeof rows).map((r) => (
                <tr key={r.kind + r.externalId + r.channel}>
                  <td className="max-w-[24rem] truncate" title={r.name}><Link className="rec-link" href={`${(r.kind === "campaign" ? sourceHref(r.channel, `Klaviyo|${emailCampaignName(r.name)}`, qs(f)) : channelHref(r.channel, qs(f))) ?? ""}#orders`}>{r.name}</Link></td>
                  <td>{r.channel === "sms" ? "SMS" : "Email"}</td>
                  {title === "Campaigns" && <td className="whitespace-nowrap">{r._min.date ? fmtDay(r._min.date.toISOString().slice(0, 10)) : "–"}</td>}
                  <td className="num">{fmt(r.s.recipients, "int")}</td>
                  <td className="num">{r.channel === "email" && r.s.recipients ? fmt(r.s.opens / r.s.recipients, "pct") : "–"}</td>
                  <td className="num">{r.s.recipients ? fmt(r.s.clicks / r.s.recipients, "pct") : "–"}</td>
                  <td className="num">{r.s.recipients ? fmt(r.s.unsubscribes / r.s.recipients, "pct") : "–"}</td>
                  <td className="num">{fmt(r.s.platOrders, "int")}</td>
                  <td className="num">{fmt(r.s.platRevenue, "money")}</td>
                  <td className="num">{r.s.recipients ? fmt((r.s.platRevenue / r.s.recipients) * 1000, "money") : "–"}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </section>
      ))}
    </Shell>
  );
}
