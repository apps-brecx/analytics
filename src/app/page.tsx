import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Card } from "@/components/Card";
import { TrendChart } from "@/components/TrendChart";
import { getFilters, qs } from "@/lib/filters";
import { CARDS, SECTIONS, adAgg, attributedByChannel, computeTotals, dailySpend, dailyStore } from "@/lib/metrics";
import { channelLabel } from "@/lib/channels";
import { MODEL_LABELS, OVERLAPPING_MODELS } from "@/lib/attribution";
import { fmt } from "@/lib/format";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function Summary({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const [cur, prev, days, spendDays, attr, ads, targets] = await Promise.all([
    computeTotals(f.range, f.channels),
    f.compareRange ? computeTotals(f.compareRange, f.channels) : Promise.resolve(null),
    dailyStore(f.range, f.channels),
    dailySpend(f.range),
    attributedByChannel(f.range, f.channels, f.model, f.window),
    adAgg(f.range),
    prisma.setting.findUnique({ where: { key: "targets" } }),
  ]);
  const boardKeys = ((await prisma.setting.findUnique({ where: { key: "board_cards" } }))?.value ?? []) as string[];
  const boardDefs = boardKeys.map((k) => CARDS.find((c) => c.key === k)).filter((c): c is (typeof CARDS)[number] => Boolean(c));
  const tgt = (targets?.value ?? {}) as Record<string, number>;
  const spark: Record<string, number[]> = {
    totalSales: days.map((d) => d.totalSales), netSales: days.map((d) => d.netSales), orders: days.map((d) => d.orders),
    newCustomers: days.map((d) => d.newCustomers), cogs: days.map((d) => d.cogs), adSpend: spendDays.map((d) => d.spend),
    aov: days.map((d) => (d.orders ? d.netSales / d.orders : 0)), shippingCost: days.map((d) => d.shippingCost), paymentFees: days.map((d) => d.paymentFees),
  };
  const chart = days.map((d, i) => {
    const spend = spendDays[i]?.spend ?? 0;
    return { day: d.day, net: Math.round(d.netSales), spend: Math.round(spend), profit: Math.round(d.netSales - d.cogs - d.shippingCost - d.paymentFees - spend) };
  });
  const spendBy: Record<string, number> = {};
  for (const a of ads) {
    const k = a.platform.startsWith("manual:") ? a.platform.slice(7) : `${a.platform}_paid`;
    spendBy[k] = (spendBy[k] ?? 0) + a.spend;
  }
  const platClaim: Record<string, number> = Object.fromEntries(ads.map((a) => [`${a.platform}_paid`, a.platValue]));
  const attrTotal = attr.reduce((s, r) => s + Number(r.revenue), 0);

  return (
    <Shell path="/" sp={searchParams}>
      <div className="flex items-baseline justify-between">
        <h1 className="page">Summary</h1>
        <span className="muted text-sm">
          {f.range.from} to {f.range.to}
          {f.compareRange ? ` · compared with ${f.compareRange.from} to ${f.compareRange.to}` : ""}
        </span>
      </div>

      {boardDefs.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-baseline justify-between"><h2 className="section">My board</h2><Link href="/settings" className="muted text-xs underline">Edit</Link></div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {boardDefs.map((d) => <Card key={d.key} def={d} value={cur[d.key] ?? 0} prev={prev ? prev[d.key] ?? 0 : null} series={spark[d.key]} target={tgt[d.key]} />)}
          </div>
        </section>
      )}

      <section className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section">Revenue, ad spend and profit by day</h2>
          <span className="muted text-xs">Contribution profit = net sales - COGS - shipping - fees - ad spend</span>
        </div>
        <TrendChart
          data={chart}
          series={[
            { key: "net", label: "Net sales", color: "var(--series-1)" },
            { key: "spend", label: "Ad spend", color: "var(--series-2)" },
            { key: "profit", label: "Contribution profit", color: "var(--series-3)" },
          ]}
        />
      </section>

      {SECTIONS.map((sec) => {
        const defs = CARDS.filter((c) => c.section === sec);
        if (sec !== "Store" && sec !== "Profit" && defs.every((d) => !cur[d.key])) return null; // hide integrations with no data yet
        return (
          <section key={sec} className="space-y-2">
            <h2 className="section">{sec}</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
              {defs.map((d) => (
                <Card key={d.key} def={d} value={cur[d.key] ?? 0} prev={prev ? prev[d.key] ?? 0 : null} series={spark[d.key]} target={tgt[d.key]} />
              ))}
            </div>
          </section>
        );
      })}

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section">
            Who really drove sales ({MODEL_LABELS[f.model]}, {f.window}-day window)
          </h2>
          <Link className="text-sm underline" href={`/attribution${qs(f)}`}>Full attribution</Link>
        </div>
        <table className="data">
          <thead>
            <tr><th>Channel</th><th className="num">Spend</th><th className="num">Orders credited</th><th className="num">Revenue credited</th><th className="num">Share</th><th className="num">ROAS</th><th className="num">Platform&apos;s own claim</th><th className="num">Over-claim</th></tr>
          </thead>
          <tbody>
            {attr.map((r) => {
              const rev = Number(r.revenue), sp = spendBy[r.channel] ?? 0, claim = platClaim[r.channel];
              return (
                <tr key={r.channel}>
                  <td>{channelLabel(r.channel)}</td>
                  <td className="num">{sp ? fmt(sp, "money") : "–"}</td>
                  <td className="num">{Number(r.orders).toFixed(1)}</td>
                  <td className="num">{fmt(rev, "money")}</td>
                  <td className="num">{fmt(attrTotal ? rev / attrTotal : 0, "pct")}</td>
                  <td className="num">{sp ? fmt(rev / sp, "ratio") : "–"}</td>
                  <td className="num">{claim ? fmt(claim, "money") : "–"}</td>
                  <td className="num">{claim && rev ? fmt(claim / rev, "ratio") : "–"}</td>
                </tr>
              );
            })}
            {!attr.length && <tr><td colSpan={8} className="muted">No attribution yet. It runs nightly once orders and pixel data exist.</td></tr>}
          </tbody>
        </table>
        <p className="muted mt-2 text-xs">
          {OVERLAPPING_MODELS.includes(f.model)
            ? <>{MODEL_LABELS[f.model]} gives the whole order to every channel the customer clicked, like the ad platforms do, so credited revenue adds up to more than real sales. </>
            : <>Credited revenue adds up to exactly the real net sales of the selected channels. </>}
          &quot;Over-claim&quot; is how many times more revenue a platform reports for itself than we credit it.
        </p>
      </section>
    </Shell>
  );
}
