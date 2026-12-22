import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { vs } from "@/components/Card";
import { Panel } from "@/components/Panel";
import { CustomerTabs, Seg } from "@/components/customers/Tabs";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { channelLabel } from "@/lib/channels";
import { afterBuy, type AfterRow } from "@/lib/after-buy";
import { customerHref, orderHref } from "@/lib/search";
import { MoreRows } from "@/components/ui/MoreRows";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const day = (d: Date) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const share = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "");

function after(ms: number) {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24), r = h % 24;
  return `${d} day${d === 1 ? "" : "s"}${r ? ` ${r} h` : ""}`;
}

const SHOW: [string, string, (r: AfterRow) => boolean][] = [
  ["all", "All", () => true],
  ["stayed", "Stayed on after buying", (r) => r.stayed],
  ["again", "Bought again", (r) => r.again],
  ["track", "Tracked their order", (r) => r.track],
  ["account", "Logged in", (r) => r.account],
  ["cart", "Added to cart, didn't buy again", (r) => r.cart && !r.again],
];

function Bars({ rows, unit }: { rows: [string, number][]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="panel-body grid gap-1.5" aria-label={unit}>
      {rows.map(([label, n]) => (
        <div key={label} className="grid grid-cols-[minmax(0,10em)_minmax(0,1fr)_3em] items-center gap-2.5 text-sm">
          <span>{label}</span>
          <span className="h-2.5 rounded-full bg-[var(--grid)]"><span className="block h-2.5 rounded-full bg-[var(--accent)]" style={{ width: `${n ? Math.max(3, (n / max) * 100) : 0}%` }} /></span>
          <b className="text-right font-semibold tabular-nums">{fmt(n, "int")}</b>
        </div>
      ))}
    </div>
  );
}

const DID: [keyof AfterRow, string][] = [["products", "Looked at products"], ["cart", "Added to cart"], ["account", "Logged in"], ["track", "Tracked order"], ["again", "Bought again"]];

export default async function AfterTheyBuyPage({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const [s, p] = await Promise.all([afterBuy(f.range), f.compareRange ? afterBuy(f.compareRange) : null]);
  const showKey = SHOW.some(([k]) => k === one(searchParams.show)) ? one(searchParams.show)! : "all";
  const [, , test] = SHOW.find(([k]) => k === showKey)!;
  const rows = s.rows.filter(test);
  const meta = s.how.find((h) => h.channel === "meta_paid")?.visits ?? 0;
  const laterVisits = s.how.filter((h) => h.channel !== "stayed").reduce((a, h) => a + h.visits, 0);

  return (
    <Shell path="/customers/after" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>After they buy</PageTitle>
        <span className="muted text-sm">Website orders placed in the selected dates · every browser we tied to the same shopper</span>
      </div>
      <CustomerTabs f={f} active="/customers/after" />

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Website buyers" v={fmt(s.buyers, "int")} hint="orders our tracking tied to a browser" vs={vs(s.buyers, p?.buyers, "int")} />
        <Stat label="Came back to the store" v={fmt(s.cameBack, "int")} vs={vs(s.cameBack, p?.cameBack, "int")} hint={`${share(s.cameBack, s.buyers)} of buyers, incl. staying on`} infoText="Any store page seen more than 30 seconds after the order, in the same visit (they stayed on) or a later one. Shopify's checkout and thank-you pages don't count." />
        <Stat label="Usually came back after" v={s.medianHours == null ? "–" : after(s.medianHours * 3_600_000)} hint="middle buyer who came back" vs={vs(s.medianHours, p?.medianHours, (h) => after(h * 3_600_000), { good: "neutral" })} />
        <Stat label="Bought again on the website" v={fmt(s.boughtAgain, "int")} vs={vs(s.boughtAgain, p?.boughtAgain, "int")} hint={`${share(s.boughtAgain, s.buyers)} of buyers, so far`} />
        <Stat label="Visits after buying" v={fmt(s.visits, "int")} vs={vs(s.visits, p?.visits, "int")} hint={`${fmt(s.recordedVisits, "int")} with video`} />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="What they did when they came back" right={<span>buyers</span>}>
          <Bars unit="buyers" rows={DID.map(([k, l]) => [l, s.did[k as keyof typeof s.did]])} />
        </Panel>
        <Panel title="When they came back" right={<span>buyers, first time back</span>}>
          <Bars unit="buyers" rows={[["Stayed on after buying", s.when.stayed], ["Later that day", s.when.sameDay], ["Next day", s.when.nextDay], ["2–3 days", s.when.twoThree], ["4+ days", s.when.later]]} />
        </Panel>
        <Panel title="What brought them back" right={<span>visits</span>}>
          <Bars unit="visits" rows={s.how.map((h) => [h.channel === "stayed" ? "Stayed on after buying" : channelLabel(h.channel), h.visits])} />
          {meta > 0 && <p className="banner warn mx-3.5 mb-3.5">{fmt(meta, "int")} of {fmt(laterVisits, "int")} later visits came from Meta ads, so some ad money goes to people who just bought.</p>}
        </Panel>
      </div>

      <Panel title="Buyers who came back" right={<span>newest return first · ▶ opens their latest recording</span>}>
        <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
          <Seg label="Show" on={showKey} options={SHOW.map(([k, l, t]) => [k, `${l} ${fmt(s.rows.filter(t).length, "int")}`])} href={(v) => `/customers/after${qs(f, { show: v === "all" ? null : v })}`} />
        </div>
        <MoreRows><DataTable className="mt-2">
          <thead><tr><th>Ordered</th><th>Buyer</th><th>What they bought</th><th>Came back after</th><th>How</th><th>What they did</th><th className="num">Visits</th><th>Video</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.orderId}>
                <td className="whitespace-nowrap"><Link className="rec-link font-medium" href={`${orderHref(r.orderId)}${qs(f, {})}`}>{r.orderName}</Link><div className="muted text-xs">{day(r.at)} · {fmt(r.total, "money")}</div></td>
                <td>{r.customerId ? <Link className="rec-link" href={`${customerHref(r.customerId)}${qs(f, {})}`}>{r.who ?? "Customer"}</Link> : <span className="muted">Not known</span>}</td>
                <td className="max-w-[22em]"><span className="line-clamp-2">{r.items ?? "–"}</span></td>
                <td className="whitespace-nowrap">{after(new Date(r.backAt!).getTime() - new Date(r.at).getTime())}</td>
                <td>{[r.stayed ? "Stayed on" : null, ...r.channels.map(channelLabel)].filter(Boolean).join(", ")}</td>
                <td>{DID.filter(([k]) => r[k]).map(([k, l]) => <span key={String(k)} className={`chip mr-1 ${k === "again" ? "text-[var(--st-good)]" : ""}`}>{l}</span>)}{!DID.some(([k]) => r[k]) && <span className="muted">Opened a page</span>}</td>
                <td className="num">{r.visits}</td>
                <td>{r.recorded ? <Link href={`/site/sessions/${r.recorded}${qs(f, {})}`} className="inline-grid h-7 w-7 place-items-center rounded-full bg-[var(--accent)] text-xs text-white" title="Watch their latest visit after buying" aria-label="Watch recording">▶</Link> : <span className="muted" title="No video for these visits">–</span>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={8} className="muted">No buyers here for these dates.</td></tr>}
          </tbody>
        </DataTable></MoreRows>
        {rows.length > 300 && <p className="muted px-3.5 py-2 text-xs">Showing the newest 300 of {fmt(rows.length, "int")}.</p>}
      </Panel>
      <p className="muted text-xs">Shopify&apos;s thank-you and order status pages can&apos;t be recorded on the Basic plan, so they show as steps, not video. Our own tracking began Dec 9, 2026, and recent orders haven&apos;t had long to come back yet.</p>
    </Shell>
  );
}
