import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { SelectAll } from "@/components/lists/SelectBox";
import { Shell } from "@/components/Shell";
import { Empty, Pager, SiteTabs } from "@/components/site/Bits";
import { RecordingSettings } from "@/components/site/RecordingSettings";
import { TeamTraffic } from "@/components/site/TeamTraffic";
import { SessionRow } from "@/components/site/SessionRow";
import { InfoTip } from "@/components/ui/InfoTip";
import { StripLegend } from "@/components/site/SessionStrip";
import { getFilters, qs } from "@/lib/filters";
import { deviceOf, elementLabel } from "@/lib/site/common";
import { FIXED, FUNNEL_STAGES, RANGES, VALUED, recFilterOptions, recFilters, recParams, sessionList, type FixedKey, type RangeKey, type ValuedKey } from "@/lib/site/queries";
import { seenPageLabel } from "@/lib/site/pages";
import { RecordingFilters, type FilterDef, type RangeDef } from "@/components/site/RecordingFilters";
import { channelLabel } from "@/lib/channels";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const PER = 40;
const SHOW: [string | null, string][] = [[null, "All visits"], ["suggested", "Worth analyzing"], ["analyzed", "Analyzed"], ["recorded", "With recording"], ["rage", "Rage clicks"], ["dead", "Dead clicks"], ["cart", "Left with a cart"], ["checkout", "Left at checkout"], ["purchased", "Purchased"], ["nobuy", "Didn't buy"], ["bounced", "Bounced"], ["long", "2+ minutes"], ["bots", "Likely bots (left out)"]];
const COUNTRY = new Intl.DisplayNames(["en"], { type: "region" });
const MAIN: (FixedKey | ValuedKey)[] = ["go", "src", "who", "prod"];
const MORE: (FixedKey | ValuedKey)[] = ["did", "prob", "hr", "rec", "camp", "land", "exitp", "cc", "br", "os"];
const rangeDef = (k: RangeKey, r: { min: number | null; max: number | null } | undefined): RangeDef => ({ key: k, label: RANGES[k].label, unit: RANGES[k].unit, min: r?.min ?? null, max: r?.max ?? null });
function valuedLabel(k: ValuedKey, key: string, label?: string): string {
  if (k === "src") return channelLabel(key);
  if (k === "camp") return key === "(none)" ? "No campaign" : key;
  if (k === "cc") { if (key === "??") return "Unknown"; try { return COUNTRY.of(key) ?? key; } catch { return key; } }
  return label ?? key;
}
const SORT: [string | null, string][] = [[null, "Newest"], ["frustrated", "Most frustrated"], ["longest", "Longest"]];

export default async function Sessions({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const show = one(searchParams.show), sort = one(searchParams.sort), page = one(searchParams.page), type = one(searchParams.type), el = one(searchParams.el), text = one(searchParams.text), msg = one(searchParams.msg), exit = one(searchParams.exit), seen = one(searchParams.seen);
  const stage = one(searchParams.stage) != null && /^\d$/.test(one(searchParams.stage)!) ? Number(one(searchParams.stage)) : null;
  const p = Math.max(0, (Number(one(searchParams.p)) || 1) - 1);
  const rf = recFilters((k) => one(searchParams[k]));
  const rp = recParams(rf);
  const keep = { dev: device === "all" ? null : device, show, sort, page, type, el, text, msg, exit, seen, stage: stage == null ? null : String(stage), ...rp };
  const [{ sessions, strips, marks, total, recorded }, opts] = await Promise.all([
    sessionList({ range: f.range, device, show: show ?? undefined, sort, page, type, el, text, msg, exit, seen, stage, limit: PER, offset: p * PER, ...rf }),
    recFilterOptions(f.range, device, rf),
  ]);
  const def = (k: FixedKey | ValuedKey): FilterDef => k in FIXED
    ? { key: k, label: FIXED[k as FixedKey].label, options: Object.entries(FIXED[k as FixedKey].choices).map(([value, c]) => ({ value, label: (c as { label: string }).label })) }
    : { key: k, label: VALUED[k as ValuedKey].label, options: (() => {
        const list = opts[k as ValuedKey].map((o) => ({ value: o.key, label: valuedLabel(k as ValuedKey, o.key, o.label), hint: `${o.n.toLocaleString()} visit${o.n === 1 ? "" : "s"}` }));
        const cur = rf[k as ValuedKey];
        return cur && !list.some((o) => o.value === cur) ? [{ value: cur, label: valuedLabel(k as ValuedKey, cur), hint: "0 visits" }, ...list] : list;
      })() };

  const narrowed: string[] = [];
  if (type === "rage_click") narrowed.push(`rage-clicked ${elementLabel(text, el)}`);
  else if (type === "dead_click") narrowed.push(`dead-clicked ${elementLabel(text, el)}`);
  else if (type === "js_error") narrowed.push(`hit the error “${(msg ?? "").slice(0, 60)}”`);
  if (page) narrowed.push(`${type ? "on" : "visited"} ${page}`);
  if (stage != null && stage < FUNNEL_STAGES.length - 1) narrowed.push(`stopped after “${FUNNEL_STAGES[stage]}”`);
  if (stage === FUNNEL_STAGES.length - 1) narrowed.push("purchased");
  if (exit) narrowed.push(`last seen on ${exit}`);
  if (seen) narrowed.push(`opened ${seenPageLabel(seen)}`);

  return (
    <Shell path="/site/sessions" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Recordings</PageTitle>
        <span className="muted text-sm">{total.toLocaleString()} visits · {recorded.toLocaleString()} with a recording · {fmtRange(f.range)}</span>
      </div>
      <SiteTabs f={f} active="/site/sessions" device={device} keep={keep} />

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="seg seg-wrap" role="group" aria-label="Show">{SHOW.map(([k, label]) => <Link prefetch={false} key={label} href={`/site/sessions${qs(f, { ...keep, show: k, p: null })}`} className={show === k ? "on" : ""} aria-current={show === k ? "true" : undefined}>{label}</Link>)}</span>
        <span className="muted ml-auto text-xs">Sort</span>
        <span className="seg" role="group" aria-label="Sort">{SORT.map(([k, label]) => <Link prefetch={false} key={label} href={`/site/sessions${qs(f, { ...keep, sort: k, p: null })}`} className={sort === k ? "on" : ""} aria-current={sort === k ? "true" : undefined}>{label}</Link>)}</span>
      </div>

      <RecordingFilters main={MAIN.map(def)} more={MORE.map(def)} current={rp}
        mainRanges={[rangeDef("len", rf.ranges.len)]} moreRanges={[rangeDef("pv", rf.ranges.pv), rangeDef("val", rf.ranges.val)]} />

      {show === "suggested" && (
        <div className="muted flex items-center gap-1 text-[13px]">Recorded visits where something probably went wrong, most telling first. Open one and press Analyze for a full breakdown. <InfoTip term="worthAnalyzing" /></div>
      )}

      {narrowed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--accent)] bg-[var(--surface-1)] px-3 py-2 text-sm">
          <span>Showing visits that {narrowed.join(" and ")}.</span>
          <Link className="underline" href={`/site/sessions${qs(f, { dev: keep.dev, show, sort, ...rp })}`}>Clear</Link>
        </div>
      )}

      {sessions.length ? (
        <section className="card">
          <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] px-3 py-2"><SelectAll kind="session" ids={sessions.map((s) => s.id)} label="Tick every visit on this page" /><StripLegend /></div>
          {sessions.map((s) => <SessionRow key={s.id} s={s} strip={strips.get(s.id) ?? []} href={`/site/sessions/${s.id}${qs(f, {})}`} marks={marks.get(s.id)} />)}
        </section>
      ) : <Empty title="No visits match">Try a wider date range or clear the filters.</Empty>}
      <Pager base="/site/sessions" f={f} keep={keep} page={p} total={total} per={PER} />
      <RecordingSettings />
      <TeamTraffic />
    </Shell>
  );
}
