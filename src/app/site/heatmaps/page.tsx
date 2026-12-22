import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Empty, Note, SiteTabs } from "@/components/site/Bits";
import { HeatmapView, type HeatMode } from "@/components/site/HeatmapView";
import { PagePicker } from "@/components/site/PagePicker";
import { getFilters, qs } from "@/lib/filters";
import { heatPages } from "@/lib/site/queries";
import { normPath, storeTemplates, typeOfPath } from "@/lib/site/pages";
import { PageViews } from "@/components/site/PageViews";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const MODES: [HeatMode, string][] = [["click", "Clicks"], ["rage_click", "Rage clicks"], ["dead_click", "Dead clicks"], ["scroll", "Scroll depth"]];

export default async function Heatmaps({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const [pages, tpl] = await Promise.all([heatPages(f.range), storeTemplates()]);
  const device = one(searchParams.dev) === "mobile" ? "mobile" : "desktop";
  const m = one(searchParams.mode);
  const mode: HeatMode = MODES.some(([k]) => k === m) ? (m as HeatMode) : "click";
  const page = one(searchParams.page) ?? pages.find((p) => p.clicks > 0)?.path ?? pages[0]?.path ?? null;
  const keep = { page, mode: mode === "click" ? null : mode, dev: device === "mobile" ? "mobile" : null };
  const link = (over: Record<string, string | null>) => `/site/heatmaps${qs(f, { ...keep, ...over })}`;
  const anyClicks = pages.some((p) => p.clicks > 0);

  return (
    <Shell path="/site/heatmaps" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>{page ? `Heat map: ${page}` : "Heat maps"}</PageTitle>
        <span className="muted text-sm">{fmtRange(f.range)}</span>
      </div>
      <SiteTabs f={f} active="/site/heatmaps" tab="/site/pages" device="all" showDevice={false} />
      <PageViews f={f} active="heat" device={device === "mobile" ? "mobile" : "all"} details={page ? { type: typeOfPath(normPath(page), tpl), path: normPath(page) } : null} heat={page} />
      {!page ? <Empty title="No page views recorded for these dates" /> : (
        <section className="card min-w-0 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <PagePicker page={page} options={pages.map((p) => ({ value: link({ page: p.path }), label: p.path, hint: `${p.views.toLocaleString()} views · ${p.clicks.toLocaleString()} clicks${p.rage ? ` · ${p.rage} rage` : ""}${p.dead ? ` · ${p.dead} dead` : ""}` }))} current={link({ page })} />
            <div className="seg seg-wrap" role="group" aria-label="Show">
              {MODES.map(([k, label]) => <Link prefetch={false} key={k} href={link({ mode: k === "click" ? null : k })} className={k === mode ? "on" : ""}>{label}</Link>)}
            </div>
            <div className="seg" role="group" aria-label="Device">
              <Link prefetch={false} href={link({ dev: null })} className={device === "desktop" ? "on" : ""}>Desktop</Link>
              <Link prefetch={false} href={link({ dev: "mobile" })} className={device === "mobile" ? "on" : ""}>Phone</Link>
            </div>
          </div>
          <HeatmapView key={`${page}|${device}|${mode}`} path={page} device={device} mode={mode} from={f.range.from} to={f.range.to} />
        </section>
      )}
      {!anyClicks && <Note>Click positions started being collected when this update went live on the store. Until visitors have clicked around with it installed, the maps are empty; scroll depth already has data from Dec 9.</Note>}
    </Shell>
  );
}
