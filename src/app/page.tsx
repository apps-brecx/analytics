import Link from "next/link";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Card, Change } from "@/components/Card";
import { Panel } from "@/components/Panel";
import { TrendChart } from "@/components/TrendChart";
import { getFilters, qs } from "@/lib/filters";
import { CARDS, SECTIONS, type CardDef, adAgg, attributedByChannel, computeTotals, dailySpend, dailyStore } from "@/lib/metrics";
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
    return { day: d.day, net: Math.round(d.netSales), spend: Math.round(spend), profit: Math.round(d.netSales - d.cogs - d.shippingCost - d.paymentFees - d.channelFees - spend) };
  });
  const spendBy: Record<string, number> = {};
  for (const a of ads) {
    const k = a.platform.startsWith("manual:") ? a.platform.slice(7) : `${a.platform}_paid`;
    spendBy[k] = (spendBy[k] ?? 0) + a.spend;
  }
  const platClaim: Record<string, number> = Object.fromEntries(ads.map((a) => [`${a.platform}_paid`, a.platValue]));
  const attrTotal = attr.reduce((s, r) => s + Number(r.revenue), 0);

  const strip = boardDefs.length ? boardDefs : DEFAULT_STRIP.map((k) => CARDS.find((c) => c.key === k)).filter((c): c is CardDef => Boolean(c));
  const val = (k: string) => cur[k] ?? 0;
  const pv = (k: string) => (prev ? prev[k] ?? 0 : null);
  const platforms = PLATFORMS.filter(([p]) => ["Spend", "Revenue", "PlatRevenue"].some((m) => val(`${p}${m}`)));
  const def = (k: string) => CARDS.find((c) => c.key === k)!;
  const tables = SECTIONS.filter((sec) => !PLATFORM_SECTIONS.has(sec)).map((sec) => [sec, CARDS.filter((c) => c.section === sec)] as const)
    .filter(([sec, defs]) => sec === "Store" || sec === "Profit" || defs.some((d) => val(d.key)));

  return (
    <Shell path="/" sp={searchParams}>
      <div className="page-head">
        <h1 className="page">Summary</h1>
        <span className="muted">
          {f.range.from} to {f.range.to}
          {f.compareRange ? `, compared with ${f.compareRange.from} to ${f.compareRange.to}` : ""}
          {boardDefs.length > 0 && <> · <Link href="/settings" className="link">Edit headline numbers</Link></>}
        </span>
      </div>

      <div className="kpis grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        {strip.map((d) => <Card key={d.key} def={d} value={val(d.key)} prev={pv(d.key)} series={spark[d.key]} target={tgt[d.key]} />)}
      </div>

      <Panel title="Performance by day" pad right={<span>Contribution profit = net sales less COGS, shipping, fees and ad spend</span>}>
        <TrendChart
          data={chart}
          series={[
            { key: "net", label: "Net sales", color: "var(--series-1)" },
            { key: "spend", label: "Ad spend", color: "var(--series-2)" },
            { key: "profit", label: "Contribution profit", color: "var(--series-3)" },
          ]}
        />
      </Panel>

      <div className="grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(340px,1fr))]">
        {tables.map(([sec, defs]) => (
          <Panel key={sec} title={SECTION_TITLES[sec] ?? sec}>
            <table className="data">
              <thead><tr><th>Metric</th><th className="num">Value</th>{prev && <th className="num">Previous</th>}{prev && <th className="num">Change</th>}</tr></thead>
              <tbody>
                {defs.map((d) => (
                  <tr key={d.key}>
                    <td title={d.formula} className="cursor-help">{d.label}</td>
                    <td className="num font-semibold">{fmt(val(d.key), d.fmt)}</td>
                    {prev && <td className="num muted">{fmt(pv(d.key), d.fmt)}</td>}
                    {prev && <td className="num"><Change def={d} value={val(d.key)} prev={pv(d.key)} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        ))}
      </div>

      {platforms.length > 0 && (
        <Panel title="Ad platforms" right={<span>Our model: {MODEL_LABELS.house}. Platform-reported figures come from each platform and overlap.</span>}>
          <table className="data min-w-[860px]">
            <thead><tr><th>Platform</th><th className="num">Spend</th><th className="num">Revenue (our model)</th><th className="num">ROAS (our model)</th><th className="num">Revenue (platform-reported)</th><th className="num">ROAS (platform-reported)</th><th className="num">CPM</th><th className="num">CTR</th><th className="num">CPC</th></tr></thead>
            <tbody>
              {platforms.map(([p, label]) => (
                <tr key={p}>
                  <td className="font-medium"><ChannelLink channel={p} keep={qs(f)} label={label} /></td>
                  {(["Spend", "Revenue", "Roas", "PlatRevenue", "PlatRoas", "Cpm", "Ctr", "Cpc"] as const).map((m) => {
                    const k = `${p}${m}`, d = def(k);
                    return <td key={m} title={d.formula} className={`num ${m === "Revenue" || m === "Roas" ? "font-semibold" : m.startsWith("Plat") ? "muted" : ""}`}>{fmt(val(k), d.fmt)}{prev && <div className="text-[11px] font-normal"><Change def={d} value={val(k)} prev={pv(k)} /></div>}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      <Panel title={`Attributed revenue by channel (${MODEL_LABELS[f.model]}, ${f.window}-day window)`} right={<Link className="link font-medium" href={`/attribution${qs(f)}`}>Open attribution</Link>}>
        <table className="data min-w-[760px]">
          <thead>
            <tr><th>Channel</th><th className="num">Spend</th><th className="num">Orders</th><th className="num">Revenue</th><th>Share of revenue</th><th className="num">ROAS</th><th className="num">Platform-reported</th><th className="num">Over-reported</th></tr>
          </thead>
          <tbody>
            {attr.map((r) => {
              const rev = Number(r.revenue), sp = spendBy[r.channel] ?? 0, claim = platClaim[r.channel];
              const share = attrTotal ? rev / attrTotal : 0;
              return (
                <tr key={r.channel}>
                  <td className="font-medium"><ChannelLink channel={r.channel} keep={qs(f)} /></td>
                  <td className="num">{sp ? fmt(sp, "money") : "–"}</td>
                  <td className="num">{Number(r.orders).toFixed(1)}</td>
                  <td className="num font-semibold">{fmt(rev, "money")}</td>
                  <td><div className="flex items-center gap-2"><div className="h-1.5 w-28 bg-[var(--grid)]"><div className="h-1.5 bg-[var(--series-1)]" style={{ width: `${Math.min(100, share * 100)}%` }} /></div><span className="w-12 text-right tabular-nums">{fmt(share, "pct")}</span></div></td>
                  <td className="num">{sp ? fmt(rev / sp, "ratio") : "–"}</td>
                  <td className="num muted">{claim ? fmt(claim, "money") : "–"}</td>
                  <td className="num">{claim && rev ? <span className={claim > rev ? "text-[var(--warn-text)]" : ""}>{claim >= rev ? "+" : "\u2212"}{Math.abs((claim / rev - 1) * 100).toFixed(0)}%</span> : "–"}</td>
                </tr>
              );
            })}
            {!attr.length && <tr><td colSpan={8} className="muted">No attribution yet. It runs nightly once orders and pixel data exist.</td></tr>}
          </tbody>
        </table>
        <p className="muted border-t border-[var(--grid)] px-3.5 py-2 text-xs">
          {OVERLAPPING_MODELS.includes(f.model)
            ? <>{MODEL_LABELS[f.model]} gives the whole order to every channel the customer clicked, like the ad platforms do, so attributed revenue adds up to more than real sales. </>
            : <>Attributed revenue adds up to the net sales of the selected channels. </>}
          Over-reported is how much more revenue a platform reports for itself than our model credits it.
        </p>
      </Panel>
    </Shell>
  );
}

const DEFAULT_STRIP = ["netSales", "orders", "aov", "adSpend", "mer", "contribution"];
const PLATFORMS = [["meta", "Meta"], ["google", "Google Ads"], ["tiktok", "TikTok"]] as const;
const PLATFORM_SECTIONS = new Set(["Meta", "Google Ads", "TikTok"]);
const SECTION_TITLES: Record<string, string> = { Marketing: "Marketing efficiency", "Email & SMS": "Email and SMS" };
