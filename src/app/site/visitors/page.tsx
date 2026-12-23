import { PageHead } from "@/components/ui/PageHead";
import { Shell } from "@/components/Shell";
import { Empty, SiteTabs, DeviceSwitch } from "@/components/site/Bits";
import { VisitorsBoard } from "@/components/site/VisitorsBoard";
import { getFilters, qs } from "@/lib/filters";
import { filterParams, visitorBoard, visitorFilters, visitorPeople } from "@/lib/site/visitors";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const PER = 50;

export default async function Visitors({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const vf = visitorFilters(searchParams);
  const p = Math.max(0, Math.min(999, (Number(one(searchParams.p)) || 1) - 1));
  const [board, list, prev] = await Promise.all([visitorBoard(f.range, vf, f.channels), visitorPeople(f.range, vf, f.channels, PER, p * PER), f.compareRange ? visitorBoard(f.compareRange, vf, f.channels) : null]);
  const base = Object.fromEntries(new URLSearchParams(qs(f, {}).slice(1)));
  const everyone = !board.people && vf.dev === "all" && !vf.src && !vf.pg && !vf.cc && vf.who === "all";

  return (
    <Shell path="/site/visitors" sp={searchParams}>
      <PageHead title="Visitors" sub={<>Every person who came to the site · {fmtRange(f.range)}</>} actions={<DeviceSwitch f={f} base="/site/visitors" device={vf.dev} keep={filterParams(vf)} />} />
      <SiteTabs f={f} active="/site/visitors" dev={vf.dev} />
      {everyone
        ? <Empty title="No visitors recorded for these dates">Pick a wider date range. Tracking started when the store script was installed on Dec 9, 2026.</Empty>
        : <VisitorsBoard board={board} people={list.people} total={list.total} pageNames={list.pageNames} vf={vf} page={p} per={PER} base={base} prev={prev && { people: prev.people, product: prev.product, cart: prev.cart, checkout: prev.checkout, bought: prev.bought }} />}
    </Shell>
  );
}
