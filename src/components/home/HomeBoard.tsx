"use client";
import { PageHead } from "@/components/ui/PageHead";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Card, Change } from "@/components/Card";
import { Panel } from "@/components/Panel";
import { Select } from "@/components/ui/Select";
import { fmt } from "@/lib/format";
import type { CardDef } from "@/lib/metrics";
import {
  BLOCK_NAMES, CHART_HEIGHT, COLS, DAY_ONLY, MAX_LINES, MIN_W, NEW_BLOCKS, OVERVIEW, WIDTHS, homeWidth, isDaily, metricHref, metricPageName, newId,
  type Block, type BlockType, type HeadSub, type Layout, type OverviewType,
} from "@/lib/home-layout";
import { resetHomeLayout, saveChartLines, saveHomeLayout } from "@/app/actions/home";
import { ChartLines } from "./ChartLines";
import { HomeChart, SERIES_COLORS } from "./HomeChart";
import { usePack } from "./usePack";
import type { Daily } from "@/lib/home-data";
import { rememberZoom, zoomOut, zoomedFrom } from "@/lib/chart-zoom";
import { markNav } from "@/components/shell/RouteBusy";
import { CardPreview, HomeReportTile } from "@/components/reports/HomeTile";
import { useShow } from "@/components/reports/bits";
import type { Ctx } from "@/components/reports/data";
import type { SavedCardRow } from "@/lib/reports/store";
import type { HomeReport } from "@/lib/reports/home";

type Props = {
  layout: Layout;              // with the lines this person ticked on its charts already applied
  chartBase: Record<string, string[]>; // each chart's own lines from the layout ("Reset" on a chart goes back to them)
  standard: Layout;            // the default everyone starts with ("Restore the default layout" goes back to it)
  personal: boolean;           // this person has saved their own layout
  cards: CardDef[];
  sections: string[];
  sectionTitles: Record<string, string>;
  cur: Record<string, number>;
  prev: Record<string, number> | null;
  daily: Daily;                // by day, or by hour when the dates are a single day
  targets: Record<string, number>;
  keep: string;                // "?range=..." so links keep the dates
  reports: Record<string, HomeReport>; // charts from custom reports, by block id, worked out for these dates
  savedCards: SavedCardRow[];  // this person's My cards from Reports, offered in "Add blocks"
  ctx: Ctx;                    // the page's dates and channels, for a card that was only just picked
  fixed: Record<FixedType, React.ReactNode>;
  headSubs: Record<HeadSub, string>; // what a section title says beside its name
  canEdit: boolean;            // may make a layout the default for everyone
  head: React.ReactNode;       // the date line beside the page name
};

type FixedType = "platforms" | "attribution" | "worth" | "metaAds" | "googleAds" | OverviewType;
type Pane = { kind: "add" } | { kind: "block"; id: string };

/** Sections that share a row with a wider one: on a middle-sized screen, where that one takes the whole row, they do too. */
const FULL_M = new Set<string>(["todo", "emailCard", "paths", "firstPages", "customers", "times"]);
const spanM = (b: Block) => (b.w <= 2 ? 4 : b.w <= 6 && !FULL_M.has(b.type) ? 6 : 12);
const spanS = (b: Block) => (b.w <= (b.type === "metric" ? 4 : 2) ? 6 : 12);
const widthLabel = (w: number) => WIDTHS.find((x) => x.w === w)?.label ?? `${w}/12`;
const same = (a: Block[], b: Block[]) => JSON.stringify(a) === JSON.stringify(b);

export function HomeBoard(p: Props) {
  const router = useRouter();
  const byKey = useMemo(() => new Map(p.cards.map((c) => [c.key, c])), [p.cards]);
  const [blocks, setBlocks] = useState<Block[]>(p.layout.blocks);
  const [base, setBase] = useState<Block[]>(p.layout.blocks);
  const [editing, setEditing] = useState(false);
  const [pane, setPane] = useState<Pane>({ kind: "add" });
  const [drawer, setDrawer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const dirty = !same(blocks, base);
  useShow("hb-");
  usePack(grid, blocks);

  // New data from the server (filters changed) while not editing: follow it.
  useEffect(() => { if (!editing) { setBlocks(p.layout.blocks); setBase(p.layout.blocks); } }, [p.layout, editing]);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("edit") === "1") { setEditing(true); setDrawer(true); } }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("hb-editing", editing);
    return () => document.documentElement.classList.remove("hb-editing");
  }, [editing]);
  // The panel takes the keyboard when it opens, and Escape closes it.
  useEffect(() => {
    if (!editing || !drawer) return;
    document.querySelector<HTMLElement>(".hb-drawer button")?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { setDrawer(false); setTimeout(() => document.querySelector<HTMLElement>("[data-drawer-back]")?.focus(), 0); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editing, drawer]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (!flash) return;
    document.getElementById(`hb-${flash}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [flash]);

  const update = (id: string, patch: Partial<Block>) => setBlocks((bs) => bs.map((b) => (b.id === id ? ({ ...b, ...patch } as Block) : b)));
  const remove = (id: string) => { setBlocks((bs) => bs.filter((b) => b.id !== id)); setPane((x) => (x.kind === "block" && x.id === id ? { kind: "add" } : x)); };
  const move = (id: string, by: number) => setBlocks((bs) => {
    const i = bs.findIndex((b) => b.id === id), j = i + by;
    if (i < 0 || j < 0 || j >= bs.length) return bs;
    const out = [...bs]; const [b] = out.splice(i, 1); out.splice(j, 0, b); return out;
  });
  const add = (b: Block, open = false) => { setBlocks((bs) => [...bs, b]); setFlash(b.id); if (open) setPane({ kind: "block", id: b.id }); };

  async function save(scope: "me" | "everyone" = "me") {
    setBusy(true); setMsg(null);
    try {
      const r = scope === "me" && same(blocks, p.standard.blocks) ? await resetHomeLayout() : await saveHomeLayout({ v: 1, blocks, added: [...NEW_BLOCKS] }, scope);
      if (!r.ok) { setMsg(r.error); return; }
      setBase(blocks); setEditing(false); setDrawer(false); setPane({ kind: "add" });
      router.refresh();
    } catch {
      setMsg("Could not save. If the dashboard asks you to sign in, sign in and try again.");
    } finally { setBusy(false); }
  }
  // Ticking lines on a chart (outside Customize) redraws at once and is saved for this person a moment later.
  const lineSave = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const setLines = (id: string, keys: string[] | null) => {
    const metrics = keys ?? p.chartBase[id];
    if (!metrics?.length) return;
    const put = (bs: Block[]) => bs.map((b) => (b.id === id && b.type === "chart" ? { ...b, metrics } : b));
    setBlocks(put); setBase(put);
    clearTimeout(lineSave.current[id]);
    lineSave.current[id] = setTimeout(() => { saveChartLines(id, keys).catch(() => undefined); }, 500);
  };

  const cancel = () => { setBlocks(base); setEditing(false); setDrawer(false); setPane({ kind: "add" }); setMsg(null); };

  // ---- drag to reorder (whole block), drag the right edge to resize
  function onDragOver(e: React.DragEvent<HTMLDivElement>, target: Block) {
    if (!drag) return;
    e.preventDefault();
    if (target.id === drag) return;
    const r = e.currentTarget.getBoundingClientRect();
    const wide = target.w >= 10;
    const after = wide ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
    setBlocks((bs) => {
      const from = bs.findIndex((b) => b.id === drag);
      const rest = bs.filter((b) => b.id !== drag);
      const to = rest.findIndex((b) => b.id === target.id) + (after ? 1 : 0);
      if (to === from) return bs;
      const out = [...rest]; out.splice(to, 0, bs[from]); return out;
    });
  }
  function startResize(e: React.PointerEvent, b: Block) {
    e.preventDefault(); e.stopPropagation();
    const g = grid.current, el = (e.currentTarget as HTMLElement).closest(".hb-b") as HTMLElement | null;
    if (!g || !el) return;
    const gap = parseFloat(getComputedStyle(g).columnGap) || 12;
    const col = (g.clientWidth - gap * (COLS - 1)) / COLS;
    const left = el.getBoundingClientRect().left;
    const moveTo = (x: number) => {
      const raw = (x - left + gap) / (col + gap);
      const allowed = WIDTHS.map((y) => y.w).filter((y) => y >= MIN_W[b.type]);
      const w = allowed.reduce((best, y) => (Math.abs(y - raw) < Math.abs(best - raw) ? y : best), allowed[0]);
      setBlocks((bs) => bs.map((y) => (y.id === b.id && y.w !== w ? ({ ...y, w } as Block) : y)));
    };
    const mv = (ev: PointerEvent) => moveTo(ev.clientX);
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); document.body.classList.remove("hb-resizing"); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
    document.body.classList.add("hb-resizing");
  }

  const openDay = (day: string) => {
    const q = new URLSearchParams(p.keep.replace(/^\?/, ""));
    q.set("range", "custom"); q.set("from", day); q.set("to", day);
    rememberZoom(day, p.keep);
    markNav(); router.push(`/?${q}`);
  };

  const selected = pane.kind === "block" ? blocks.find((b) => b.id === pane.id) ?? null : null;

  return (
    <div className={`hb-wrap ${editing ? "is-editing" : ""}`}>
      <PageHead title="Home" sub={p.head} actions={!editing && (
          <button type="button" className="btn" onClick={() => { setEditing(true); setPane({ kind: "add" }); setDrawer(true); }}>
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden><path d="M2 3h5v5H2zM9 3h5v3H9zM9 8h5v5H9zM2 10h5v3H2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
            Customize
          </button>
      )} />

      {editing && (
        <div className="hb-hint">
          Drag a block to move it, drag its right edge to change its width, click it to change what it shows. Nothing changes until you save, and your layout is yours: other people keep their own.
          {blocks.length === 0 && <> The page is empty: add blocks from the panel on the right.</>}
        </div>
      )}

      <div ref={grid} className="hb-grid">
        {blocks.map((b) => {
          const style = { ["--w" as string]: b.w, ["--wm" as string]: spanM(b), ["--ws" as string]: spanS(b) } as React.CSSProperties;
          const body = <BlockBody b={b} p={p} byKey={byKey} editing={editing} onDay={openDay} setLines={setLines} />;
          if (!editing) return <div key={b.id} id={`hb-${b.id}`} className={`hb-b hb-w${b.w} t-${b.type}`} style={style}>{body}</div>;
          const isSel = selected?.id === b.id;
          return (
            <div key={b.id} id={`hb-${b.id}`} style={style}
              className={`hb-b hb-w${b.w} t-${b.type} hb-edit ${isSel ? "is-sel" : ""} ${drag === b.id ? "is-drag" : ""} ${flash === b.id ? "is-new" : ""}`}
              onPointerDown={(e) => { (e.currentTarget as HTMLElement).draggable = !(e.target as Element).closest(".hb-resize, .hb-tools"); }}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", b.id); setDrag(b.id); }}
              onDragOver={(e) => onDragOver(e, b)}
              onDrop={(e) => e.preventDefault()}
              onDragEnd={(e) => { (e.currentTarget as HTMLElement).draggable = false; setDrag(null); }}
              onClick={() => { setPane({ kind: "block", id: b.id }); setDrawer(true); }}>
              <div className="hb-tools">
                <button type="button" className="hb-grip" aria-label={`Move ${blockTitle(b, byKey)} (arrow keys)`} title="Drag to move. Arrow keys move it too."
                  onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); move(b.id, -1); } if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); move(b.id, 1); } }}>
                  <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden>{[2, 7, 12].flatMap((y) => [<circle key={`a${y}`} cx="3" cy={y} r="1.2" />, <circle key={`b${y}`} cx="7" cy={y} r="1.2" />])}</svg>
                </button>
                <span className="hb-tools-w">{widthLabel(b.w)}</span>
                <button type="button" className="hb-tool" aria-label="Remove block" title="Remove" onClick={(e) => { e.stopPropagation(); remove(b.id); }}>
                  <svg width="11" height="11" viewBox="0 0 14 14" aria-hidden><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                </button>
              </div>
              <div className="hb-body">{body}</div>
              <div className="hb-resize" title="Drag to change the width" onPointerDown={(e) => startResize(e, b)} />
            </div>
          );
        })}
      </div>

      {editing && (
        <div className="hb-bar" role="toolbar" aria-label="Layout editing">
          <span className="hb-bar-text">{dirty ? "Unsaved changes" : "Editing layout"}</span>
          <button type="button" data-drawer-back="" className="btn" onClick={() => { setPane({ kind: "add" }); setDrawer(true); }}><Plus /> Add blocks</button>
          <button type="button" className="btn" disabled={busy} onClick={cancel}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !dirty} onClick={() => save()}>{busy ? "Saving…" : "Save layout"}</button>
        </div>
      )}

      {editing && drawer && (
        <aside className="hb-drawer" aria-label="Customize Home">
          <div className="hb-drawer-top">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">Customize Home</strong>
              <span className="flex items-center gap-2">
                <span className="muted text-xs">{dirty ? "Unsaved changes" : "No changes"}</span>
                <button type="button" className="ui-icon-btn" aria-label="Close panel" title="Close this panel (you stay in editing)" onClick={() => setDrawer(false)}>
                  <svg width="11" height="11" viewBox="0 0 14 14" aria-hidden><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                </button>
              </span>
            </div>
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn btn-primary flex-1" disabled={busy || !dirty} onClick={() => save()}>{busy ? "Saving…" : "Save layout"}</button>
              <button type="button" className="btn flex-1" disabled={busy} onClick={cancel}>Cancel</button>
            </div>
            <p className="muted mt-1.5 text-xs">
              Saved for you only; other people keep their own.{" "}
              {p.canEdit && (
                <button type="button" className="link" disabled={busy} onClick={() => save("everyone")}
                  title="New people, and anyone who hasn't arranged their own Home page, will start with this layout. Layouts people saved for themselves stay as they are.">
                  Make it the default for everyone
                </button>
              )}
            </p>
            {msg && <p className="mt-2 text-xs text-[var(--bad-text)]">{msg}</p>}
            <div className="hb-tabs mt-3" role="tablist">
              <button type="button" role="tab" aria-selected={pane.kind === "add"} onClick={() => setPane({ kind: "add" })}>Add blocks</button>
              <button type="button" role="tab" aria-selected={pane.kind === "block"} disabled={!selected} onClick={() => selected && setPane({ kind: "block", id: selected.id })}>
                {selected ? "Selected block" : "Click a block to edit it"}
              </button>
            </div>
          </div>
          <div className="hb-drawer-body">
            {selected
              ? <BlockSettings b={selected} p={p} byKey={byKey} update={(x) => update(selected.id, x)} remove={() => remove(selected.id)} move={(by) => move(selected.id, by)}
                  index={blocks.indexOf(selected)} count={blocks.length} />
              : <AddPanel p={p} blocks={blocks} byKey={byKey} add={add} restore={() => { setBlocks(p.standard.blocks); setPane({ kind: "add" }); }} />}
          </div>
        </aside>
      )}
    </div>
  );
}

function blockTitle(b: Block, byKey: Map<string, CardDef>): string {
  if (b.type === "metric") return byKey.get(b.metric)?.label ?? b.metric;
  if (b.type === "chart" || b.type === "table" || b.type === "heading") return b.title || BLOCK_NAMES[b.type];
  return BLOCK_NAMES[b.type];
}

/** On a chart of one picked day: the way back out to the dates it was opened from. */
function ZoomOut({ day, keep }: { day: string; keep: string }) {
  const from = useSyncExternalStore(noSubscribe, () => zoomedFrom(day), () => null);
  const out = zoomOut(keep, from);
  return <Link className="btn" href={out.href} title={`Zoom out to ${out.label}`}><span aria-hidden>←</span> Back to {out.label}</Link>;
}
const noSubscribe = () => () => {};

// ------------------------------------------------------------------ what a block shows

function BlockBody({ b, p, byKey, editing, onDay, setLines }: { b: Block; p: Props; byKey: Map<string, CardDef>; editing: boolean; onDay: (d: string) => void; setLines?: (id: string, keys: string[] | null) => void }) {
  const val = (k: string) => p.cur[k] ?? 0;
  const pv = (k: string) => (p.prev ? p.prev[k] ?? 0 : null);
  switch (b.type) {
    case "metric": {
      const d = byKey.get(b.metric);
      if (!d) return null;
      const card = <Card def={d} value={val(d.key)} prev={pv(d.key)} series={p.daily.series[d.key]?.slice(0, (p.daily.until ?? Infinity) + 1)} target={p.targets[d.key]} />;
      return editing ? <div className="hb-tile">{card}</div>
        : <Link href={metricHref(d, p.keep)} className="hb-tile" title={`Open ${metricPageName(d)}`}>{card}</Link>;
    }
    case "chart": {
      const defs = b.metrics.map((k) => byKey.get(k)).filter((d): d is CardDef => Boolean(d));
      // One day is drawn hour by hour. Lines only known per day (ad spend, profit, Klaviyo) can't be, so they are
      // left off with a note; each line keeps the colour it has in the Lines picker.
      const hourly = p.daily.by === "hour";
      const shown = defs.filter((d) => p.daily.series[d.key]);
      const missing = defs.filter((d) => !p.daily.series[d.key]);
      const lines = shown.map((d) => ({ key: d.key, label: d.label, fmt: d.fmt, values: p.daily.series[d.key] ?? [] }));
      const colors = shown.map((d) => SERIES_COLORS[b.metrics.indexOf(d.key) % SERIES_COLORS.length]);
      const own = p.chartBase[b.id];
      const title = (b.title || "Chart").replace(/\bby day\b/i, (m) => (hourly ? (m[0] === "B" ? "By hour" : "by hour") : m));
      const names = (ds: CardDef[]) => list(ds.map((d) => d.label));
      const right = !editing && (
        <>
          {!hourly && <span className="hidden sm:inline">Click a day to open it</span>}
          {hourly && p.ctx.preset === "custom" && <ZoomOut day={p.ctx.range.from} keep={p.keep} />}
          {setLines && <ChartLines selected={b.metrics} byKey={byKey} onChange={(k) => setLines(b.id, k)} onReset={() => setLines(b.id, null)}
            canReset={Boolean(own) && own.join() !== b.metrics.join()} dayOnly={hourly ? DAY_ONLY : undefined} />}
        </>
      );
      return (
        <Panel title={title} pad right={right}>
          {lines.length
            ? <div className="hb-chart" data-room={CHART_HEIGHT[b.h] / 2} style={{ minHeight: CHART_HEIGHT[b.h] }}><div>
                <HomeChart days={p.daily.days} lines={lines} colors={colors} style={b.style} height="100%" by={p.daily.by} until={p.daily.until} onDay={editing || hourly ? undefined : onDay} />
              </div></div>
            : <div className="hb-chart-empty" style={{ height: CHART_HEIGHT[b.h] }}>{names(missing)} {missing.length > 1 ? "are" : "is"} only reported by the day, not by the hour. Pick 2 or more days at the top to see {missing.length > 1 ? "them" : "it"} here, or add a sales line with Lines.</div>}
          {lines.length > 0 && missing.length > 0 && (
            <p className="hb-chart-note">{names(missing)} {missing.length > 1 ? "are" : "is"} only reported by the day, not by the hour, so {missing.length > 1 ? "they show" : "it shows"} when 2 or more days are picked.</p>
          )}
        </Panel>
      );
    }
    case "table": {
      const defs = b.metrics.map((k) => byKey.get(k)).filter((d): d is CardDef => Boolean(d));
      return (
        <Panel title={b.title || "Metrics"}>
          <DataTable>
            <thead><tr><th>Metric</th><th className="num">Value</th>{p.prev && <th className="num">Previous</th>}{p.prev && <th className="num">Change</th>}</tr></thead>
            <tbody>
              {defs.map((d) => (
                <tr key={d.key}>
                  <td title={d.formula}>{editing ? d.label : <Link className="hb-rowlink" href={metricHref(d, p.keep)}>{d.label}</Link>}</td>
                  <td className="num font-semibold">{fmt(val(d.key), d.fmt)}</td>
                  {p.prev && <td className="num muted">{fmt(pv(d.key), d.fmt)}</td>}
                  {p.prev && <td className="num"><Change def={d} value={val(d.key)} prev={pv(d.key)} /></td>}
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      );
    }
    case "heading": return <h2 className="hb-heading">{b.title || "Section"}{b.sub && <span>{p.headSubs[b.sub]}</span>}</h2>;
    case "report": return <HomeReportTile r={p.reports[b.id]} editing={editing} />;
    case "card": {
      if (p.reports[b.id]) return <HomeReportTile r={p.reports[b.id]} editing={editing} />;
      const c = p.savedCards.find((x) => x.id === b.cardId);
      return <CardPreview card={c?.block.spec && { name: c.name, spec: c.block.spec }} ctx={p.ctx} />;
    }
    default: return <>{p.fixed[b.type]}</>;
  }
}

// ------------------------------------------------------------------ the "Add blocks" list

type NoId<T> = T extends unknown ? Omit<T, "id"> : never;
type Cand = { block: NoId<Block>; label: string; open?: boolean };
type Peek = Cand & { top: number };

const FIXED_TEXT: Record<FixedType | "heading", string> = {
  platforms: "Spend, revenue, ROAS, CPM, CTR and CPC for Meta, Google Ads and TikTok, by our model and as each platform reports it. Each platform name opens its channel page.",
  attribution: "Revenue the selected attribution model credits to each marketing channel, with spend, ROAS and how much each platform over-reports. Each channel name opens its page.",
  todo: "The findings of the last nightly check, most important first, with what each is worth a week. Click one to see what happened and what to do.",
  channels: "One row per marketing channel: sales, share of all sales, orders, spend, ROAS, profit, new customers and more, by the model you pick. Each name opens its page.",
  emailCard: "How email and texts are doing: sales, orders, share of all sales and profit, by day, and the health of the list (opens, clicks, unsubscribes, new people).",
  metaCard: "How Meta Ads are doing: sales, spend, sales per $1 and profit, by day, and what is getting better or worse.",
  googleCard: "How Google Ads are doing: sales, spend, sales per $1 and profit, by day, and what is getting better or worse.",
  leaving: "How many visits look at a product, add to cart, start checkout and buy, and where the others leave. For everyone, phones or computers.",
  paths: "How many visits people make before buying and how long they take, for new and returning customers.",
  searches: "What Google visitors were searching for (us by name, a flavor, another brand) and how often each group buys.",
  firstPages: "The pages most visits start on, with how many of them bought.",
  products: "Best sellers, the products that moved most against the comparison dates, and what is about to run out.",
  customers: "Sales from first-time and returning customers, average orders, and who is due to buy again.",
  states: "Sales by shipping state on a map, with the change against the comparison dates.",
  times: "An average day of the week and time of day, in orders or sales.",
  worth: "Up to five things to look at first: days a number moved far from normal (last 14 days) and the biggest website leaks of the last 7 days. Each one links to where to dig in.",
  heading: "A title that splits the page into sections, like Sales or Ads.",
  metaAds: "Meta's spend, sales, ROAS (pick the model) and what Meta reports, then its best and worst ads, ad sets or campaigns for the dates. Each name opens that ad.",
  googleAds: "Google Ads' spend, sales, ROAS (pick the model) and what Google reports, then its best and worst campaigns or ad groups for the dates. Each name opens it.",
};

/** One or two lines on what a block shows, for the preview beside the "Add blocks" list. */
function describe(c: Cand, byKey: Map<string, CardDef>): { text: string; opens?: string } {
  const b = c.block as Block;
  const names = (ks: string[]) => ks.map((k) => byKey.get(k)?.label ?? k);
  if (b.type === "metric") { const d = byKey.get(b.metric); return { text: d?.formula ?? "", opens: d ? `Clicking the tile opens ${metricPageName(d)}.` : undefined }; }
  if (b.type === "chart") return { text: c.open ? "Starts with one line. After adding it, pick up to eight lines, lines or bars, and the height." : `Day by day over the dates you picked: ${list(names(b.metrics))}.`, opens: "Clicking a day opens Summary for just that day." };
  if (b.type === "table") return { text: c.open ? "Starts with one row. After adding it, pick the metrics and their order." : `Value, previous period and change for ${b.metrics.length} metrics: ${list(names(b.metrics).slice(0, 6))}${b.metrics.length > 6 ? " and more" : ""}.`, opens: "Each row opens the page behind that number." };
  if (b.type === "card") return { text: "One of your saved cards from Reports, with the dates picked at the top.", opens: "Open card, on the finished tile, opens it in Reports." };
  if (b.type === "report") return { text: "A chart from one of your custom reports, with the dates picked at the top.", opens: "Its title opens the report." };
  return { text: FIXED_TEXT[b.type] };
}

function useNarrowSheet() {
  const [n, setN] = useState(false);
  useEffect(() => { const m = window.matchMedia("(max-width: 760px)"); const f = () => setN(m.matches); f(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return n;
}

function AddPanel({ p, blocks, byKey, add, restore }: { p: Props; blocks: Block[]; byKey: Map<string, CardDef>; add: (b: Block, open?: boolean) => void; restore: () => void }) {
  const [q, setQ] = useState("");
  const [peek, setPeek] = useState<Peek | null>(null);
  const narrow = useNarrowSheet();
  const onPage = new Map<string, number>();
  for (const b of blocks) if (b.type === "metric") onPage.set(b.metric, (onPage.get(b.metric) ?? 0) + 1);
  const has = (t: BlockType) => blocks.some((b) => b.type === t);
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const myCards = p.savedCards.filter((c) => match(c.name));
  const daily = (keys: string[]) => keys.filter((k) => p.cards.some((c) => c.key === k));
  const charts: { title: string; metrics: string[]; style: "line" | "bars" }[] = [
    { title: "Sales, ad spend and profit by day", metrics: ["netSales", "adSpend", "contribution"], style: "line" },
    { title: "Orders by day", metrics: ["orders"], style: "bars" },
    { title: "Ad spend by platform", metrics: daily(["metaSpend", "googleSpend", "tiktokSpend"]), style: "bars" },
    { title: "MER by day", metrics: ["mer"], style: "line" },
    { title: "Website sessions by day", metrics: ["sessions"], style: "bars" },
  ];
  const doAdd = (c: Cand) => { add({ ...c.block, id: newId(c.block.type) } as Block, c.open); setPeek(null); };

  // A row in the list. On a computer, pointing at it (or tabbing to it) previews it and clicking adds it.
  // On a phone, tapping it shows the preview with an Add button.
  const item = (key: string, c: Cand, right?: React.ReactNode, disabled = false) => (
    <button key={key} type="button" className={`hb-add ${peek?.label === c.label ? "is-peek" : ""}`} disabled={disabled}
      onMouseEnter={(e) => !narrow && setPeek({ ...c, top: e.currentTarget.getBoundingClientRect().top })}
      onFocus={(e) => !narrow && setPeek({ ...c, top: e.currentTarget.getBoundingClientRect().top })}
      onMouseLeave={() => !narrow && setPeek(null)} onBlur={() => !narrow && setPeek(null)}
      onClick={() => (narrow ? setPeek({ ...c, top: 0 }) : doAdd(c))}>
      <span>{c.label}</span>{right ?? <Plus />}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      {narrow && peek && <PeekCard c={peek} p={p} byKey={byKey} inline onAdd={() => doAdd(peek)} onClose={() => setPeek(null)} />}
      {!narrow && peek && <PeekCard c={peek} p={p} byKey={byKey} />}
      <div>
        <input className="input w-full" placeholder="Search cards and metrics" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search cards and metrics" />
        <p className="muted mt-1.5 text-xs">{narrow ? "Tap anything to preview it with your numbers." : "Point at anything to preview it with your numbers. Click to add it."}</p>
      </div>

      {(!q || myCards.length > 0) && (
        <section>
          <h3 className="hb-h3">My cards</h3>
          {myCards.map((c) => {
            const on = blocks.some((b) => b.type === "card" && b.cardId === c.id);
            return item(`card-${c.id}`, { label: c.name, block: { type: "card", w: homeWidth(c.block.w), cardId: c.id } }, on ? <span className="muted text-xs">On the page</span> : undefined, on);
          })}
          {!q && <p className="muted text-xs">{p.savedCards.length ? "" : "Charts, tables and numbers you save on Reports show up here. "}<a className="link" href={`/reports/cards/new${p.keep}`}>Make a new card</a></p>}
        </section>
      )}

      {!q && (
        <>
          <section>
            <h3 className="hb-h3">Charts</h3>
            {charts.filter((c) => c.metrics.length).map((c) => (
              item(c.title, { label: c.title, block: { type: "chart", w: 12, title: c.title, metrics: c.metrics, style: c.style, h: "m" } })
            ))}
            {item("own-chart", { label: "Build your own chart", open: true, block: { type: "chart", w: 6, title: "New chart", metrics: ["netSales"], style: "line", h: "m" } })}
          </section>
          <section>
            <h3 className="hb-h3">Tables and panels</h3>
            {p.sections.map((s) => (
              item(s, { label: `${p.sectionTitles[s] ?? s} table`, block: { type: "table", w: 4, title: p.sectionTitles[s] ?? s, metrics: p.cards.filter((c) => c.section === s).map((c) => c.key) } })
            ))}
            {item("own-table", { label: "Build your own table", open: true, block: { type: "table", w: 4, title: "My metrics", metrics: ["netSales"] } })}
            {([...OVERVIEW, "worth", "platforms", "metaAds", "googleAds", "attribution"] as const).map((t) => (
              item(t, { label: BLOCK_NAMES[t], block: { type: t, w: MIN_W[t] <= 4 ? 4 : MIN_W[t] <= 6 ? 6 : 12 } as NoId<Block> }, has(t) ? <span className="muted text-xs">On the page</span> : undefined, has(t))
            ))}
            {item("heading", { label: "Section title", open: true, block: { type: "heading", w: 12, title: "New section" } })}
          </section>
        </>
      )}

      <section>
        <h3 className="hb-h3">Number tiles</h3>
        {p.sections.map((s) => {
          const defs = p.cards.filter((c) => c.section === s && (match(c.label) || match(s)));
          if (!defs.length) return null;
          return (
            <div key={s} className="mb-2">
              <div className="hb-group">{p.sectionTitles[s] ?? s}</div>
              {defs.map((d) => (
                item(d.key, { label: d.label, block: { type: "metric", w: 2, metric: d.key } },
                  <span className="flex items-center gap-2">{onPage.get(d.key) ? <span className="muted text-xs">On the page</span> : null}<Plus /></span>)
              ))}
            </div>
          );
        })}
      </section>

      {!q && (p.personal || !same(blocks, p.standard.blocks)) && (
        <section className="border-t border-[var(--border)] pt-3">
          <button type="button" className="link text-xs" onClick={restore}>Restore the default layout</button>
          <p className="muted mt-1 text-xs">Puts back the layout everyone starts with. Nothing changes until you save.</p>
        </section>
      )}
    </div>
  );
}

const PEEK_W: Record<BlockType, number> = { metric: 280, chart: 560, table: 440, platforms: 640, attribution: 640, worth: 360, heading: 320, metaAds: 640, googleAds: 640, report: 560, card: 560,
  todo: 360, channels: 640, emailCard: 380, metaCard: 380, googleCard: 380, leaving: 560, paths: 440, searches: 560, firstPages: 440, products: 600, customers: 360, states: 600, times: 440 };

/** What a block will look like with the current numbers, shown before it is added. */
function PeekCard({ c, p, byKey, inline = false, onAdd, onClose }: { c: Peek; p: Props; byKey: Map<string, CardDef>; inline?: boolean; onAdd?: () => void; onClose?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(c.top);
  useLayoutEffect(() => {
    if (inline || !ref.current) return;
    const h = ref.current.offsetHeight;
    setTop(Math.max(8, Math.min(c.top - 8, window.innerHeight - h - 8)));
  }, [c, inline]);
  const b = { ...c.block, id: "peek" } as Block;
  const d = describe(c, byKey);
  return (
    <div ref={ref} className={inline ? "hb-peek is-inline" : "hb-peek"} style={inline ? undefined : { top, width: PEEK_W[b.type] }} role="note" aria-label={`Preview of ${c.label}`}>
      <div className="hb-peek-show"><BlockBody b={b} p={p} byKey={byKey} editing onDay={() => {}} /></div>
      <div className="hb-peek-text">
        <strong>{c.label}</strong>
        {d.text && <p>{d.text}</p>}
        {d.opens && <p className="muted">{d.opens}</p>}
        {inline && (
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn btn-primary" onClick={onAdd}><Plus /> Add to page</button>
            <button type="button" className="btn" onClick={onClose}>Close</button>
          </div>
        )}
      </div>
    </div>
  );
}

function Plus() {
  return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0"><path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}

// ------------------------------------------------------------------ settings for the selected block

function BlockSettings({ b, p, byKey, update, remove, move, index, count }: {
  b: Block; p: Props; byKey: Map<string, CardDef>; update: (x: Partial<Block>) => void; remove: () => void; move: (by: number) => void; index: number; count: number;
}) {
  const option = (d: CardDef) => ({ value: d.key, label: d.label, hint: p.sectionTitles[d.section] ?? d.section, tip: d.formula });
  return (
    <div className="flex flex-col gap-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{BLOCK_NAMES[b.type]}</div>

      {(b.type === "chart" || b.type === "table" || b.type === "heading") && (
        <label className="hb-field"><span>Title</span>
          <input className="input w-full" value={b.title} maxLength={80} onChange={(e) => update({ title: e.target.value })} />
        </label>
      )}

      {b.type === "metric" && (
        <div className="hb-field"><span>Metric</span>
          <Select ariaLabel="Metric" search wide value={b.metric} onChange={(v) => update({ metric: v })} options={p.cards.map(option)} />
          <p className="muted text-xs">Clicking the tile opens {metricPageName(byKey.get(b.metric) ?? { key: b.metric, section: "" })}.</p>
        </div>
      )}

      {b.type === "chart" && (() => {
        const unit = byKey.get(b.metrics[0])?.fmt;
        const addable = p.cards.filter((d) => isDaily(d.key) && !b.metrics.includes(d.key) && (!unit || d.fmt === unit));
        return (
          <>
            <MetricList keys={b.metrics} byKey={byKey} max={MAX_LINES} min={1} onChange={(metrics) => update({ metrics })}
              addOptions={addable.map(option)} note={unit ? `Up to ${MAX_LINES}. Lines on one chart share a unit, so only ${unitName(unit)} metrics can be added to this one.` : undefined} />
            <div className="hb-field"><span>Draw as</span>
              <Seg value={b.style} options={[["line", "Lines"], ["bars", "Bars"]]} onChange={(v) => update({ style: v as "line" | "bars" })} />
            </div>
            <div className="hb-field"><span>Height</span>
              <Seg value={b.h} options={[["s", "Short"], ["m", "Medium"], ["l", "Tall"]]} onChange={(v) => update({ h: v as "s" | "m" | "l" })} />
            </div>
          </>
        );
      })()}

      {b.type === "table" && (
        <MetricList keys={b.metrics} byKey={byKey} max={40} min={1} onChange={(metrics) => update({ metrics })}
          addOptions={p.cards.filter((d) => !b.metrics.includes(d.key)).map(option)} />
      )}

      <div className="hb-field"><span>Width</span>
        <Seg value={String(b.w)} options={WIDTHS.filter((x) => x.w >= MIN_W[b.type]).map((x) => [String(x.w), x.label])} onChange={(v) => update({ w: Number(v) })} />
      </div>

      <div className="hb-field"><span>Position</span>
        <div className="flex gap-2">
          <button type="button" className="btn" disabled={index <= 0} onClick={() => move(-1)}>Move earlier</button>
          <button type="button" className="btn" disabled={index >= count - 1} onClick={() => move(1)}>Move later</button>
        </div>
      </div>

      <div className="border-t border-[var(--border)] pt-3">
        <button type="button" className="btn danger" onClick={remove}>Remove this block</button>
      </div>
    </div>
  );
}


function MetricList({ keys, byKey, max, min, onChange, addOptions, note }: {
  keys: string[]; byKey: Map<string, CardDef>; max: number; min: number; onChange: (k: string[]) => void;
  addOptions: { value: string; label: string; hint?: string; tip?: string }[]; note?: string;
}) {
  const mv = (i: number, by: number) => { const out = [...keys]; const [k] = out.splice(i, 1); out.splice(i + by, 0, k); onChange(out); };
  return (
    <div className="hb-field"><span>Metrics</span>
      <ul className="hb-mlist">
        {keys.map((k, i) => (
          <li key={k}>
            <span className="truncate">{byKey.get(k)?.label ?? k}</span>
            <span className="flex shrink-0 gap-0.5">
              <button type="button" className="ui-icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => mv(i, -1)}>↑</button>
              <button type="button" className="ui-icon-btn" aria-label="Move down" disabled={i === keys.length - 1} onClick={() => mv(i, 1)}>↓</button>
              <button type="button" className="ui-icon-btn" aria-label="Remove" disabled={keys.length <= min} onClick={() => onChange(keys.filter((x) => x !== k))}>×</button>
            </span>
          </li>
        ))}
      </ul>
      {keys.length < max && addOptions.length > 0 && (
        <Select key={keys.join(",")} ariaLabel="Add a metric" search wide placeholder="Add a metric…" value="" onChange={(v) => v && onChange([...keys, v])} options={addOptions} />
      )}
      {note && <p className="muted text-xs">{note}</p>}
    </div>
  );
}

function Seg({ value, options, onChange }: { value: string; options: (readonly [string, string])[] | [string, string][]; onChange: (v: string) => void }) {
  return (
    <div className="seg flex-wrap" role="radiogroup">
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? "on" : ""} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

const unitName = (f: string) => ({ money: "dollar", int: "count", pct: "percentage", ratio: "ratio", num: "number", duration: "time" } as Record<string, string>)[f] ?? f;

/** "A", "A and B", "A, B and C". */
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
