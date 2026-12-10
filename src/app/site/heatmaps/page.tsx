import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Empty, Note, SiteTabs } from "@/components/site/Bits";
import { HeatmapView, type HeatMode } from "@/components/site/HeatmapView";
import { getFilters, qs } from "@/lib/filters";
import { heatPages } from "@/lib/site/queries";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const MODES: [HeatMode, string][] = [["click", "Clicks"], ["rage_click", "Rage clicks"], ["dead_click", "Dead clicks"], ["scroll", "Scroll depth"]];

export default async function Heatmaps({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const pages = await heatPages(f.range);
  const device = one(searchParams.dev) === "mobile" ? "mobile" : "desktop";
  const m = one(searchParams.mode);
  const mode: HeatMode = MODES.some(([k]) => k === m) ? (m as HeatMode) : "click";
  const page = one(searchParams.page) ?? pages.find((p) => p.clicks > 0)?.path ?? pages[0]?.path ?? null;
  const keep = { page, mode: mode === "click" ? null : mode, dev: device === "mobile" ? "mobile" : null };
  const link = (over: Record<string, string | null>) => `/site/heatmaps${qs(f, { ...keep, ...over })}`;
  const anyClicks = pages.some((p) => p.clicks > 0);

  return (
    <Shell path="/site" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Heat maps</h1>
        <span className="muted text-sm">{f.range.from} to {f.range.to}</span>
      </div>
      <SiteTabs f={f} active="/site/heatmaps" device="all" showDevice={false} />
      {!page ? <Empty title="No page views recorded for these dates" /> : (
        <section className="card min-w-0 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <details className="relative">
              <summary className="btn flex cursor-pointer list-none items-center gap-2"><span className="muted text-xs">Page</span><span className="max-w-[22rem] truncate font-medium">{page}</span><span aria-hidden>▾</span></summary>
              <div className="absolute left-0 top-full z-20 mt-1 max-h-[70vh] w-[26rem] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-1 shadow-lg">
                {pages.map((p) => (
                  <Link key={p.path} href={link({ page: p.path })} className={`block rounded-md px-2 py-1.5 text-sm ${p.path === page ? "bg-[var(--grid)] font-medium" : "hover:bg-[var(--grid)]"}`}>
                    <div className="truncate" title={p.path}>{p.path}</div>
                    <div className="muted text-xs">{p.views.toLocaleString()} views · {p.clicks.toLocaleString()} clicks{p.rage ? ` · ${p.rage} rage` : ""}{p.dead ? ` · ${p.dead} dead` : ""}</div>
                  </Link>
                ))}
              </div>
            </details>
            <div className="flex flex-wrap gap-1 rounded-[10px] bg-[var(--grid)] p-1">
              {MODES.map(([k, label]) => <Link key={k} href={link({ mode: k === "click" ? null : k })} className={`tab ${k === mode ? "on" : ""}`}>{label}</Link>)}
            </div>
            <div className="flex gap-1 rounded-[10px] bg-[var(--grid)] p-1">
              <Link href={link({ dev: null })} className={`tab ${device === "desktop" ? "on" : ""}`}>Desktop</Link>
              <Link href={link({ dev: "mobile" })} className={`tab ${device === "mobile" ? "on" : ""}`}>Phone</Link>
            </div>
          </div>
          <HeatmapView key={`${page}|${device}|${mode}`} path={page} device={device} mode={mode} from={f.range.from} to={f.range.to} />
        </section>
      )}
      {!anyClicks && <Note>Click positions started being collected when this update went live on the store. Until visitors have clicked around with it installed, the maps are empty; scroll depth already has data from Dec 9.</Note>}
    </Shell>
  );
}
