"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Card, Change } from "@/components/Card";
import { Panel } from "@/components/Panel";
import { Select } from "@/components/ui/Select";
import { fmt } from "@/lib/format";
import type { CardDef } from "@/lib/metrics";
import {
  BLOCK_NAMES, CHART_HEIGHT, COLS, MIN_W, WIDTHS, isDaily, metricHref, metricPageName, newId,
  type Block, type BlockType, type Layout,
} from "@/lib/home-layout";
import { resetHomeLayout, saveHomeLayout } from "@/app/actions/home";
import { HomeChart } from "./HomeChart";

type Props = {
  layout: Layout;
  standard: Layout;            // the default everyone starts with ("Restore the default layout" goes back to it)
  personal: boolean;           // this person has saved their own layout
  cards: CardDef[];
  sections: string[];
  sectionTitles: Record<string, string>;
  cur: Record<string, number>;
  prev: Record<string, number> | null;
  daily: { days: string[]; series: Record<string, number[]> };
  targets: Record<string, number>;
  keep: string;                // "?range=..." so links keep the dates
  fixed: Record<"platforms" | "attribution", React.ReactNode>;
  head: React.ReactNode;       // the page title and date line
};

type Pane = { kind: "add" } | { kind: "block"; id: string };

const spanM = (w: number) => (w <= 2 ? 4 : w <= 6 ? 6 : 12);
const spanS = (w: number) => (w <= 2 ? 6 : 12);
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

  // New data from the server (filters changed) while not editing: follow it.
  useEffect(() => { if (!editing) { setBlocks(p.layout.blocks); setBase(p.layout.blocks); } }, [p.layout, editing]);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("edit") === "1") { setEditing(true); setDrawer(true); } }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("hb-editing", editing);
    return () => document.documentElement.classList.remove("hb-editing");
  }, [editing]);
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
      const r = scope === "me" && same(blocks, p.standard.blocks) ? await resetHomeLayout() : await saveHomeLayout({ v: 1, blocks }, scope);
      if (!r.ok) { setMsg(r.error); return; }
      setBase(blocks); setEditing(false); setDrawer(false); setPane({ kind: "add" });
      router.refresh();
    } catch {
      setMsg("Could not save. If the dashboard asks you to sign in, sign in and try again.");
    } finally { setBusy(false); }
  }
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
    router.push(`/?${q}`);
  };

  const selected = pane.kind === "block" ? blocks.find((b) => b.id === pane.id) ?? null : null;

  return (
    <div className={`hb-wrap ${editing ? "is-editing" : ""}`}>
      <div className="page-head">
        {p.head}
        {!editing && (
          <button type="button" className="btn btn-sm" onClick={() => { setEditing(true); setPane({ kind: "add" }); setDrawer(true); }}>
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden><path d="M2 3h5v5H2zM9 3h5v3H9zM9 8h5v5H9zM2 10h5v3H2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
            Customize
          </button>
        )}
      </div>

      {editing && (
        <div className="hb-hint">
          Drag a block to move it, drag its right edge to change its width, click it to change what it shows. Nothing changes until you save, and your layout is yours: other people keep their own.
          {blocks.length === 0 && <> The page is empty: add blocks from the panel on the right.</>}
        </div>
      )}

      <div ref={grid} className="hb-grid">
        {blocks.map((b) => {
          const style = { ["--w" as string]: b.w, ["--wm" as string]: spanM(b.w), ["--ws" as string]: spanS(b.w) } as React.CSSProperties;
          const body = <BlockBody b={b} p={p} byKey={byKey} editing={editing} onDay={openDay} />;
          if (!editing) return <div key={b.id} id={`hb-${b.id}`} className={`hb-b t-${b.type}`} style={style}>{body}</div>;
          const isSel = selected?.id === b.id;
          return (
            <div key={b.id} id={`hb-${b.id}`} style={style}
              className={`hb-b t-${b.type} hb-edit ${isSel ? "is-sel" : ""} ${drag === b.id ? "is-drag" : ""} ${flash === b.id ? "is-new" : ""}`}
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
          <button type="button" className="btn btn-sm" onClick={() => { setPane({ kind: "add" }); setDrawer(true); }}><Plus /> Add blocks</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={cancel}>Cancel</button>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !dirty} onClick={() => save()}>{busy ? "Saving…" : "Save layout"}</button>
        </div>
      )}

      {editing && drawer && (
        <aside className="hb-drawer" aria-label="Customize Summary">
          <div className="hb-drawer-top">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-[13px]">Customize Summary</strong>
              <span className="flex items-center gap-2">
                <span className="muted text-xs">{dirty ? "Unsaved changes" : "No changes"}</span>
                <button type="button" className="hb-tool" aria-label="Close panel" title="Close this panel (you stay in editing)" onClick={() => setDrawer(false)}>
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
              <button type="button" className="link" disabled={busy} onClick={() => save("everyone")}
                title="New people, and anyone who hasn't arranged their own Summary, will start with this layout. Layouts people saved for themselves stay as they are.">
                Make it the default for everyone
              </button>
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
              : <AddPanel p={p} blocks={blocks} add={add} restore={() => { setBlocks(p.standard.blocks); setPane({ kind: "add" }); }} />}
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

// ------------------------------------------------------------------ what a block shows

function BlockBody({ b, p, byKey, editing, onDay }: { b: Block; p: Props; byKey: Map<string, CardDef>; editing: boolean; onDay: (d: string) => void }) {
  const val = (k: string) => p.cur[k] ?? 0;
  const pv = (k: string) => (p.prev ? p.prev[k] ?? 0 : null);
  switch (b.type) {
    case "metric": {
      const d = byKey.get(b.metric);
      if (!d) return null;
      const card = <Card def={d} value={val(d.key)} prev={pv(d.key)} series={p.daily.series[d.key]} target={p.targets[d.key]} />;
      return editing ? <div className="hb-tile">{card}</div>
        : <Link href={metricHref(d, p.keep)} className="hb-tile" title={`${d.formula}\n\nClick to open ${metricPageName(d)}`}>{card}</Link>;
    }
    case "chart": {
      const defs = b.metrics.map((k) => byKey.get(k)).filter((d): d is CardDef => Boolean(d));
      const lines = defs.map((d) => ({ key: d.key, label: d.label, values: p.daily.series[d.key] ?? [] }));
      return (
        <Panel title={b.title || "Chart"} pad right={!editing && <span>Click a day to open it</span>}>
          <HomeChart days={p.daily.days} lines={lines} unit={defs[0]?.fmt ?? "money"} style={b.style} height={CHART_HEIGHT[b.h]} onDay={editing ? undefined : onDay} />
        </Panel>
      );
    }
    case "table": {
      const defs = b.metrics.map((k) => byKey.get(k)).filter((d): d is CardDef => Boolean(d));
      return (
        <Panel title={b.title || "Metrics"}>
          <table className="data">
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
          </table>
        </Panel>
      );
    }
    case "heading": return <h2 className="hb-heading">{b.title || "Section"}</h2>;
    default: return <>{p.fixed[b.type]}</>;
  }
}

// ------------------------------------------------------------------ the "Add blocks" list

function AddPanel({ p, blocks, add, restore }: { p: Props; blocks: Block[]; add: (b: Block, open?: boolean) => void; restore: () => void }) {
  const [q, setQ] = useState("");
  const onPage = new Map<string, number>();
  for (const b of blocks) if (b.type === "metric") onPage.set(b.metric, (onPage.get(b.metric) ?? 0) + 1);
  const has = (t: BlockType) => blocks.some((b) => b.type === t);
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const daily = (keys: string[]) => keys.filter((k) => p.cards.some((c) => c.key === k));
  const charts: { title: string; metrics: string[]; style: "line" | "bars" }[] = [
    { title: "Sales, ad spend and profit by day", metrics: ["netSales", "adSpend", "contribution"], style: "line" },
    { title: "Orders by day", metrics: ["orders"], style: "bars" },
    { title: "Ad spend by platform", metrics: daily(["metaSpend", "googleSpend", "tiktokSpend"]), style: "bars" },
    { title: "MER by day", metrics: ["mer"], style: "line" },
    { title: "Website sessions by day", metrics: ["sessions"], style: "bars" },
  ];

  return (
    <div className="flex flex-col gap-4">
      <input className="input w-full" placeholder="Search metrics" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search metrics" />

      {!q && (
        <>
          <section>
            <h3 className="hb-h3">Charts</h3>
            {charts.filter((c) => c.metrics.length).map((c) => (
              <button key={c.title} type="button" className="hb-add" onClick={() => add({ id: newId("chart"), type: "chart", w: 12, title: c.title, metrics: c.metrics, style: c.style, h: "m" })}>
                <span>{c.title}</span><Plus />
              </button>
            ))}
            <button type="button" className="hb-add" onClick={() => add({ id: newId("chart"), type: "chart", w: 6, title: "New chart", metrics: ["netSales"], style: "line", h: "m" }, true)}>
              <span>Build your own chart</span><Plus />
            </button>
          </section>
          <section>
            <h3 className="hb-h3">Tables and panels</h3>
            {p.sections.map((s) => (
              <button key={s} type="button" className="hb-add" onClick={() => add({ id: newId("table"), type: "table", w: 4, title: p.sectionTitles[s] ?? s, metrics: p.cards.filter((c) => c.section === s).map((c) => c.key) })}>
                <span>{p.sectionTitles[s] ?? s} table</span><Plus />
              </button>
            ))}
            <button type="button" className="hb-add" onClick={() => add({ id: newId("table"), type: "table", w: 4, title: "My metrics", metrics: ["netSales"] }, true)}>
              <span>Build your own table</span><Plus />
            </button>
            {(["platforms", "attribution"] as const).map((t) => (
              <button key={t} type="button" className="hb-add" disabled={has(t)} onClick={() => add({ id: newId(t), type: t, w: 12 })}>
                <span>{BLOCK_NAMES[t]}</span>{has(t) ? <span className="muted text-xs">On the page</span> : <Plus />}
              </button>
            ))}
            <button type="button" className="hb-add" onClick={() => add({ id: newId("heading"), type: "heading", w: 12, title: "New section" }, true)}>
              <span>Section title</span><Plus />
            </button>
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
                <button key={d.key} type="button" className="hb-add" title={d.formula} onClick={() => add({ id: newId("metric"), type: "metric", w: 2, metric: d.key })}>
                  <span>{d.label}</span>
                  <span className="flex items-center gap-2">{onPage.get(d.key) ? <span className="muted text-xs">On the page</span> : null}<Plus /></span>
                </button>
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
            <MetricList keys={b.metrics} byKey={byKey} max={4} min={1} onChange={(metrics) => update({ metrics })}
              addOptions={addable.map(option)} note={unit ? `Lines on one chart share a unit, so only ${unitName(unit)} metrics can be added to this one.` : undefined} />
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
          <button type="button" className="btn btn-sm" disabled={index <= 0} onClick={() => move(-1)}>Move earlier</button>
          <button type="button" className="btn btn-sm" disabled={index >= count - 1} onClick={() => move(1)}>Move later</button>
        </div>
      </div>

      <div className="border-t border-[var(--border)] pt-3">
        <button type="button" className="btn btn-sm hb-danger" onClick={remove}>Remove this block</button>
      </div>
    </div>
  );
}

const unitName = (f: string) => ({ money: "dollar", int: "count", pct: "percentage", ratio: "ratio", num: "number", duration: "time" } as Record<string, string>)[f] ?? f;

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
              <button type="button" className="hb-tool" aria-label="Move up" disabled={i === 0} onClick={() => mv(i, -1)}>↑</button>
              <button type="button" className="hb-tool" aria-label="Move down" disabled={i === keys.length - 1} onClick={() => mv(i, 1)}>↓</button>
              <button type="button" className="hb-tool" aria-label="Remove" disabled={keys.length <= min} onClick={() => onChange(keys.filter((x) => x !== k))}>×</button>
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
