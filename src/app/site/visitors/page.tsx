import Link from "next/link";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Chip, DeviceIcon, Empty, Pager, SiteTabs, Tile, CountryTag } from "@/components/site/Bits";
import { getFilters, qs } from "@/lib/filters";
import { clock, deviceOf, dur, rate, visitorName } from "@/lib/site/common";
import { visitorList, visitorMix } from "@/lib/site/queries";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const PER = 50;
const SHOW: [string | null, string][] = [[null, "Everyone"], ["returning", "Came back"], ["carts", "Carted, did not buy"], ["customers", "Bought"], ["frustrated", "Rage clicked"]];
const STEP_COLOR = (st: number) => (st >= 10 ? "var(--st-good)" : st >= 6 ? "var(--st-critical)" : st >= 4 ? "var(--st-serious)" : st >= 3 ? "var(--series-1)" : "var(--border)");
const stageOf = (st: number) => (st >= 10 ? "Bought" : st >= 6 ? "Reached checkout" : st >= 4 ? "Added to cart" : st >= 3 ? "Viewed products" : "Browsed");
const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
const REGION = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
const country = (c: string) => { try { return /^[A-Z]{2}$/.test(c) ? REGION?.of(c) ?? c : "Unknown"; } catch { return c; } };

function Bars({ title, rows }: { title: string; rows: { k: string; n: number; icon?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n)), total = rows.reduce((a, r) => a + r.n, 0);
  return (
    <section className="card p-4">
      <h2 className="section mb-3">{title}</h2>
      <div className="space-y-1.5">
        {rows.map((r) => (
          <div key={r.k} className="grid grid-cols-[9.5rem_1fr_4.5rem] items-center gap-2 text-sm">
            <span className="truncate" title={r.k}>{r.icon ? `${r.icon} ` : ""}{r.k}</span>
            <span className="h-3 rounded bg-[var(--grid)]"><span className="block h-3 rounded" style={{ width: `${(r.n / max) * 100}%`, background: "var(--series-1)" }} /></span>
            <span className="text-right tabular-nums">{r.n.toLocaleString()} <span className="muted text-xs">{pct(rate(r.n, total))}</span></span>
          </div>
        ))}
      </div>
    </section>
  );
}

export default async function Visitors({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const show = one(searchParams.show);
  const p = Math.max(0, (Number(one(searchParams.p)) || 1) - 1);
  const keep = { dev: device === "all" ? null : device, show };
  const [mix, list] = await Promise.all([visitorMix(f.range, device), visitorList(f.range, device, show, PER, p * PER)]);
  const maxHour = Math.max(1, ...mix.byHour.map((h) => h.n));

  return (
    <Shell path="/site/visitors" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Visitors</h1>
        <span className="muted text-sm">Every person who came to the site · {f.range.from} to {f.range.to}</span>
      </div>
      <SiteTabs f={f} active="/site/visitors" device={device} keep={keep} />
      {!mix.visitors ? <Empty title="No visitors recorded for these dates" /> : (
        <>
          <section className="kpis grid-cols-2 lg:grid-cols-5">
            <Tile label="People" info="people" value={mix.visitors.toLocaleString()} sub={`${mix.sessions.toLocaleString()} visits between them`} />
            <Tile label="First time here" info="firstTimeHere" value={pct(rate(mix.fresh, mix.visitors))} sub={`${mix.fresh.toLocaleString()} new · ${(mix.visitors - mix.fresh).toLocaleString()} returning`} />
            <Tile label="Put something in the cart" info="peopleCarted" value={pct(rate(mix.carters, mix.visitors))} sub={`${mix.carters.toLocaleString()} people`} />
            <Tile label="Bought" info="peopleBought" value={pct(rate(mix.buyers, mix.visitors))} sub={`${mix.buyers.toLocaleString()} people`} />
            <Tile label="We know who they are" info="peopleKnown" value={pct(rate(mix.known, mix.visitors))} sub="gave an email or ordered before" />
          </section>

          <div className="grid gap-4 lg:grid-cols-3">
            <Bars title="Where they are" rows={mix.countries.map((c) => ({ k: country(c.k), n: c.n, icon: c.k && /^[A-Za-z]{2}$/.test(c.k) ? c.k.toUpperCase() : "" }))} />
            <Bars title="What they browse on" rows={mix.devices} />
            <section className="card p-4">
              <h2 className="section mb-3">When they visit (store time)</h2>
              <div className="flex h-28 items-end gap-[3px]">
                {mix.byHour.map((h) => <div key={h.h} className="flex-1 rounded-t" style={{ height: `${Math.max(2, (h.n / maxHour) * 100)}%`, background: "var(--series-1)" }} title={`${h.h}:00 · ${h.n.toLocaleString()} visits`} />)}
              </div>
              <div className="muted mt-1 flex justify-between text-xs"><span>12 am</span><span>6 am</span><span>noon</span><span>6 pm</span><span>11 pm</span></div>
            </section>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SHOW.map(([k, label]) => <Link key={label} href={`/site/visitors${qs(f, { ...keep, show: k })}`} className={`chip !px-3 !py-1 !text-[13px] bg-[var(--surface-1)] ${show === k ? "!border-[var(--accent)] font-semibold" : ""}`}>{label}</Link>)}
            <span className="muted ml-auto text-xs">{list.total.toLocaleString()} people</span>
          </div>

          <section className="card overflow-x-auto">
            <table className="data">
              <thead><tr><th className="sel-cell"><SelectAll kind="visitor" ids={list.visitors.map((v) => v.id)} label="Tick every visitor shown" /></th><th>Visitor</th><th>Last seen</th><th>Came from</th><th>Visits</th><th className="num">Pages</th><th className="num">Time on site</th><th>Furthest they got</th><th /></tr></thead>
              <tbody>
                {list.visitors.map((v) => (
                  <tr key={v.id}>
                    <td className="sel-cell"><SelectBox kind="visitor" id={v.id} label={`Tick ${visitorName(v.id)}`} /></td>
                    <td>
                      <Link href={`/site/visitors/${v.id}${qs(f, {})}`} className="font-medium hover:underline">{visitorName(v.id)}</Link>
                      <div className="muted flex items-center gap-1.5 text-xs"><CountryTag c={v.country} /><DeviceIcon device={v.device} />{v.browser}{v.os ? ` · ${v.os}` : ""}{v.isNew ? "" : " · returning"}</div>
                    </td>
                    <td className="whitespace-nowrap">{clock(v.lastSeen)}</td>
                    <td className="max-w-[10rem] truncate"><ChannelLink channel={v.channel} /></td>
                    <td>
                      <span className="inline-flex items-center gap-1" title={`${v.sessions} visits, coloured by how far each one got`}>
                        {v.steps.slice(-12).map((st, i) => <span key={i} className="inline-block h-3 w-3 rounded-sm" style={{ background: STEP_COLOR(st) }} />)}
                        <span className="muted ml-1 text-xs">{v.sessions}</span>
                      </span>
                    </td>
                    <td className="num">{v.pageviews}</td>
                    <td className="num">{dur(v.engagedMs)}</td>
                    <td><Chip color={STEP_COLOR(v.step)}>{stageOf(v.step)}{v.revenue > 0 ? ` $${Math.round(v.revenue)}` : ""}</Chip>{v.rage > 0 && <span className="ml-1"><Chip color="var(--st-critical)">{v.rage} rage</Chip></span>}</td>
                    <td className="whitespace-nowrap text-xs">{v.recorded > 0 ? <Link className="underline" href={`/site/visitors/${v.id}${qs(f, {})}`}>▶ {v.recorded} recording{v.recorded === 1 ? "" : "s"}</Link> : <span className="muted">no recording</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pager base="/site/visitors" f={f} keep={keep} page={p} total={list.total} per={PER} />
          <p className="muted text-xs">Visitors are anonymous, so each one gets a made-up name that stays the same every time they come back on the same device. Squares under Visits: grey browsed, blue viewed products, orange carted, red reached checkout, green bought.</p>
        </>
      )}
    </Shell>
  );
}
