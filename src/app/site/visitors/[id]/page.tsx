import { BackLink } from "@/components/back/BackLink";
import { AddToList } from "@/components/lists/AddToList";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { DeviceIcon, SiteTabs, Tile, CountryTag } from "@/components/site/Bits";
import { SessionRow } from "@/components/site/SessionRow";
import { StripLegend } from "@/components/site/SessionStrip";
import { channelLabel } from "@/lib/channels";
import { getFilters, qs } from "@/lib/filters";
import { clock, dur, visitorName } from "@/lib/site/common";
import { visitorDetail } from "@/lib/site/queries";
import { WhoCard } from "@/components/site/WhoCard";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function VisitorPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const d = /^[A-Za-z0-9_-]{8,64}$/.test(params.id) ? await visitorDetail(params.id) : null;
  if (!d) notFound();
  const { visitor: v, sessions, strips, marks, orders, who } = d;
  const last = sessions[0];
  const pages = sessions.reduce((a, s) => a + s.pageviews, 0), time = sessions.reduce((a, s) => a + s.engagedMs, 0);
  const spent = orders.reduce((a, o) => a + Number(o.netSales ?? 0), 0);
  return (
    <Shell path="/site/visitors" sp={searchParams}>
      <SiteTabs f={f} active="/site/visitors" device="all" showDevice={false} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <BackLink parent={["All visitors", `/site/visitors${qs(f, {})}`]} here={`Visitor: ${who.customer?.name || who.customer?.email || visitorName(v.id)}`} />
        <h1 className="page">{who.customer?.name || who.customer?.email || visitorName(v.id)}</h1>
        {last && <><CountryTag c={last.country} /><span className="muted inline-flex items-center gap-1 text-sm"><DeviceIcon device={last.device} />{last.browser}{last.os ? ` · ${last.os}` : ""}</span></>}
        <span className="ml-auto"><AddToList kind="visitor" id={v.id} small /></span>
      </div>
      <WhoCard who={who} order={null} visitorId={v.id} visitorHref={`/site/visitors/${v.id}${qs(f, {})}`} />
      <section className="kpis grid-cols-2 lg:grid-cols-5">
        <Tile label="First seen" infoText="When our tracking first saw this browser, and the channel of that first visit." value={clock(v.firstSeen)} sub={v.firstChannel ? `came from ${channelLabel(v.firstChannel)}` : undefined} />
        <Tile label="Visits" infoText="Visits from this browser (the latest 100). A visit ends after 30 minutes without activity." value={String(sessions.length)} sub={`last on ${last ? clock(new Date(last.startedAt)) : "–"}`} />
        <Tile label="Pages viewed" infoText="Page views across the visits listed." value={pages.toLocaleString()} />
        <Tile label="Time on site" infoText="Time the tab was open and in front, across the visits listed." value={dur(time)} />
        <Tile label="Orders" infoText="Orders placed from this browser, and their net sales added up." value={orders.length ? `${orders.length} · $${spent.toFixed(2)}` : "None yet"} sub={orders.map((o) => o.name).slice(0, 3).join(", ") || undefined} />
      </section>
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2"><span className="section">Every visit, newest first</span><StripLegend /></div>
        {sessions.map((s) => <SessionRow key={s.id} s={s} strip={strips.get(s.id) ?? []} href={`/site/sessions/${s.id}${qs(f, {})}`} showVisitor={false} marks={marks.get(s.id)} />)}
        {!sessions.length && <div className="muted p-4 text-sm">No visits on record.</div>}
      </section>
    </Shell>
  );
}
