"use client";
import { PageTitle } from "@/components/PageTitle";
// One report: a 12-column grid of blocks (charts, tables, notes, section titles) that all follow the top bar's
// dates, comparison and sales channels. Drag blocks to move them; the builder opens to add or change a chart.
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Chevron } from "@/components/ui/Popover";
import { autoTitle, emptySpec, isGrain, type Block } from "@/lib/reports/blocks";
import type { ReportFull } from "@/lib/reports/store";
import { toCsv } from "@/lib/reports/view";
import { addToHome, blockToCard, cardToReport, listCards, createReport, deleteReport, discardNewReport, duplicateReport, listVersions, markReport, restoreVersion, saveAsTemplate, saveReport } from "@/app/actions/reports";
import { AiBar, BehindDrawer, Builder, type AiNote } from "./Builder";
import { ChartView, type PointClick } from "./charts";
import { askAi, runChart, useChart } from "./data";
import { compareName, useReports, useTopBar } from "./ctx";
import { Icon, Item, Menu, Modal, downloadPng, downloadText, say, uid, useShow } from "./bits";
import { ShareDialog } from "./Share";
import { toView } from "@/lib/reports/view";

const WIDTHS: [number, string][] = [[3, "¼"], [4, "⅓"], [6, "½"], [8, "⅔"], [12, "Full"]];
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function ReportView({ report, edit }: { report: ReportFull; edit: string | null }) {
  const { ctx, canAi } = useReports();
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  const top = useTopBar();
  useShow("rb-");
  const [blocks, setBlocks] = useState<Block[]>(report.blocks);
  const [name, setName] = useState(report.name);
  const [starred, setStarred] = useState(report.starred);
  const [pinned, setPinned] = useState(report.pinned);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "share" | "versions" | "template" | "cards">(null);
  const [aiMsg, setAiMsg] = useState<string[] | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  // A chart the AI made that still waits for a question to be answered: opened in the builder, kept only if saved.
  const [pending, setPending] = useState<Block | null>(null);
  useEffect(() => { setBlocks(report.blocks); setName(report.name); setStarred(report.starred); setPinned(report.pinned); }, [report.updatedAt, report.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const ro = report.role === "view";
  const nameT = useRef<ReturnType<typeof setTimeout>>();

  const go = (editId: string | null) => {
    const u = new URLSearchParams(sp.toString());
    if (editId) u.set("edit", editId); else u.delete("edit");
    u.delete("ai"); u.delete("new");
    router.push(`${path}?${u.toString()}`, { scroll: true });
  };
  async function save(next: Block[], note?: string) {
    const before = blocks;
    setBlocks(next);
    const r = await saveReport(report.id, { blocks: next, note });
    if (!r.ok) { setBlocks(before); say(r.error); }
  }

  if (edit) {
    const existing = blocks.find((x) => x.id === edit) ?? (pending?.id === edit ? pending : undefined);
    const b: Block = existing ?? { id: edit === "new" ? uid() : edit, kind: "chart", w: blocks.length ? 6 : 12, spec: emptySpec() };
    const aiText = sp.get("ai");
    const startAi: AiNote | null = aiText ? { text: aiText, steps: [], ask: [], prev: null } : readNote(edit);
    return <Builder key={edit} backLabel={blocks.length ? name : "Reports"} block={b} startAi={startAi} onDone={async (nb, then) => {
      if (nb) {
        const isNew = !blocks.some((y) => y.id === nb.id);
        const next = isNew ? [...blocks, nb] : blocks.map((y) => (y.id === nb.id ? nb : y));
        const title = nb.spec?.title || "chart";
        const r = await saveReport(report.id, { blocks: next, note: `${isNew ? "Added" : "Changed"} "${title}"`, ...(!blocks.length && name === "Untitled report" ? { name: title } : {}) });
        if (!r.ok) { say(r.error); return; }
        setBlocks(next);
        if (!blocks.length && name === "Untitled report") setName(title);
        if (then?.to === "home") {
          const h = await addToHome(report.id, nb.id);
          if (h.ok) { say(h.already ? "Saved. It's already on your Home." : "Added to your Home. It's also saved in this report."); router.push(`/?${withoutEdit(sp)}&show=${h.homeId}`); return; }
          say(`Saved in the report, but not added to Home: ${h.error}`);
        }
        go(null);
        return;
      }
      // Cancelled on a report made just for this chart (New report, or the AI on the Reports page): don't keep it.
      if (sp.get("new") === "1") { await discardNewReport(report.id); router.push(`/reports?${withoutEdit(sp)}`); return; }
      go(null);
    }} />;
  }

  async function toHome(blockId: string) {
    const r = await addToHome(report.id, blockId);
    if (!r.ok) { say(r.error); return; }
    say(r.already ? "It's already on your Home." : "Added to your Home.", { text: "See it on Home", go: () => router.push(`/?${withoutEdit(sp)}&show=${r.homeId}`) });
  }

  async function toCards(blockId: string) {
    const r = await blockToCard(report.id, blockId);
    if (!r.ok) { say(r.error); return; }
    say("Saved to My cards on the Reports page. You can add it to other reports or to Home from there.");
  }

  const add = (kind: Block["kind"]) => {
    if (kind === "chart") { go(uid()); return; }
    const text = kind === "heading" ? "New section" : "Write a note for everyone who reads this report.";
    save([...blocks, { id: uid(), kind, w: kind === "heading" ? 12 : 6, text }], kind === "heading" ? "Added a section title" : "Added a note");
  };

  async function aiReport(text: string) {
    setAiBusy(true);
    try {
      const r = await askAi(text, null, "report", ctx);
      const dates = { range: r.dates, compare: r.compare };
      if (r.action === "template" && r.template) {
        const c = await createReport({ template: r.template });
        if (c.ok) { say(r.steps[0] ?? "Made a new report from a template."); top({ ...dates, path: `/reports/${c.id}`, extra: { edit: null, ai: null } }); } else say(c.error);
        return;
      }
      if (r.dates || r.compare) top(dates);
      if (r.action === "every_chart" && r.every) {
        const x = r.every.x, cmp = r.every.compare;
        const next = blocks.map((b) => (b.kind === "chart" && b.spec ? { ...b, spec: { ...b.spec, ...(cmp != null ? { compare: cmp } : {}), q: { ...b.spec.q, x: x && isGrain(x) && (b.spec.q.x == null || isGrain(b.spec.q.x)) && b.spec.chart !== "number" && b.spec.chart !== "pie" ? x : b.spec.q.x } } } : b));
        await save(next, `AI: ${text}`.slice(0, 200));
        setAiMsg(r.steps.length ? r.steps : ["Changed every chart."]);
        return;
      }
      if (r.action === "chart" && r.spec) {
        const nb: Block = { id: uid(), kind: "chart", w: 6, spec: { ...r.spec, title: r.spec.title || autoTitle(r.spec) } };
        if (r.ask.length) { keepNote(nb.id, { text, steps: r.steps, ask: r.ask, prev: null }); setPending(nb); top({ ...dates, extra: { edit: nb.id, ai: null } }); return; }
        await save([...blocks, nb], `AI added "${nb.spec!.title}"`);
        setAiMsg([`Added "${nb.spec!.title}" at the bottom`, ...r.steps.slice(0, 4)]);
        setTimeout(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }), 80);
        return;
      }
      setAiMsg(r.steps.length ? r.steps : ["Couldn't set that up. Try saying it another way."]);
    } catch (e) { say((e as Error).message); } finally { setAiBusy(false); }
  }

  async function downloadAll() {
    const parts: string[] = [];
    for (const b of blocks) if (b.kind === "chart" && b.spec?.q.metrics.length) {
      try { parts.push(`${b.spec.title}\n${toCsv(toView(await runChart(b.spec, ctx)))}`); } catch { parts.push(`${b.spec.title}\n(couldn't be worked out)`); }
    }
    downloadText(`${name}.csv`, parts.join("\n\n"));
  }
  const present = () => { document.documentElement.classList.add("rb-present"); document.documentElement.requestFullscreen?.().catch(() => {}); };

  return (
    <div className="space-y-3">
      <div className="rb-rhead">
        <Link href={`/reports?${withoutEdit(sp)}&tab=mine`} className="muted rb-crumb">Reports</Link><span className="muted">/</span>
        {ro ? <PageTitle>{name}</PageTitle> : <input className="rb-name-in" value={name} aria-label="Report name" autoFocus={!blocks.length && name === "Untitled report"} onFocus={(e) => { if (name === "Untitled report") e.currentTarget.select(); }}
          onChange={(e) => { const v = e.target.value; setName(v); clearTimeout(nameT.current); nameT.current = setTimeout(() => { if (v.trim()) saveReport(report.id, { name: v }); }, 700); }} />}
        <button className="ui-icon-btn rb-noprint" aria-label={starred ? "Unstar" : "Star"} onClick={() => { setStarred(!starred); markReport(report.id, { starred: !starred }); }}>{Icon.star(starred)}</button>
        <div className="ml-auto flex flex-wrap items-center gap-2 rb-noprint">
          <span className="muted text-xs">{report.mine ? "Yours" : `By ${report.ownerName ?? "a teammate"}`} · saved {when(report.updatedAt)}{report.team !== "none" ? ` · team can ${report.team}` : ""}{report.link ? " · link on" : ""}</span>
          {!ro && <Menu label={<>{Icon.plus} Add</>} btn="Add a block" className="btn">{(c) => <>
            <Item onClick={() => { c(); add("chart"); }}>New card (chart, table or number)</Item><Item onClick={() => { c(); setDialog("cards"); }}>One of my saved cards</Item>
            <div className="rb-sep" /><Item onClick={() => { c(); add("text"); }}>Text note</Item><Item onClick={() => { c(); add("heading"); }}>Section title</Item></>}</Menu>}
          {report.mine && <button className="btn" onClick={() => setDialog("share")}>Share</button>}
          <Menu label={<>Download <Chevron /></>} btn="Download" className="btn">{(c) => <>
            <Item onClick={() => { c(); window.print(); }}>PDF of the whole report (print, then Save as PDF)</Item>
            <Item onClick={() => { c(); downloadAll(); }}>CSV with every chart (opens in Excel)</Item></>}</Menu>
          <Menu label={Icon.dots} btn="More" className="ui-icon-btn">{(c) => <>
            <Item onClick={() => { c(); present(); }}>Present full screen</Item>
            <Item onClick={() => { c(); setPinned(!pinned); markReport(report.id, { pinned: !pinned }).then(() => router.refresh()); say(pinned ? "Taken off your menu." : "Pinned. It's under Reports in your side menu."); }}>{pinned ? "Unpin from my menu" : "Pin to my menu"}</Item>
            <Item onClick={() => { c(); setDialog("versions"); }}>Version history</Item>
            <Item onClick={async () => { c(); const r = await duplicateReport(report.id); if (r.ok) { say("Made you a copy you can change."); router.push(`/reports/${r.id}?${withoutEdit(sp)}`); } else say(r.error); }}>Duplicate</Item>
            <Item onClick={() => { c(); setDialog("template"); }}>Save as a template</Item>
            {report.mine && <Item danger onClick={async () => { c(); const r = await deleteReport(report.id); if (r.ok) { say(`Deleted "${name}". You can bring it back from Reports for 30 days.`); router.push(`/reports?${withoutEdit(sp)}`); } else say(r.error); }}>Delete report</Item>}</>}</Menu>
        </div>
      </div>
      {report.deleted && <div className="rb-banner">This report is deleted and will be gone for good 30 days after it was deleted. <button className="ui-link" onClick={async () => { const r = await deleteReport(report.id, true); if (r.ok) { say("Brought back."); router.refresh(); } else say(r.error); }}>Bring it back</button></div>}
      {ro && <div className="rb-banner rb-noprint">You can view this report. To change it, <button className="ui-link" onClick={async () => { const r = await duplicateReport(report.id); if (r.ok) router.push(`/reports/${r.id}?${withoutEdit(sp)}`); else say(r.error); }}>make your own copy</button>.</div>}
      {!ro && canAi && <AiBar busy={aiBusy} placeholder='Ask AI to add or change something: "add orders by sales channel as a table" or "make everything weekly"' onAsk={aiReport} />}
      {aiMsg && <div className="rb-ai-said card rb-noprint"><div className="rb-ai-said-h"><span className="rb-ai-ic">{Icon.spark}</span><b>Done.</b><button className="ui-icon-btn ml-auto" aria-label="Dismiss" onClick={() => setAiMsg(null)}>{Icon.x}</button></div><ul className="rb-ai-steps">{aiMsg.map((m, i) => <li key={i}>{m}</li>)}</ul></div>}
      <div className="rb-grid">
        {blocks.map((b) => <BlockCard key={b.id} b={b} ro={ro} onHome={() => toHome(b.id)} onSaveCard={() => toCards(b.id)} dragging={dragging} setDragging={setDragging} onEdit={() => (ro ? say("You can view this report. Make your own copy to change it.") : go(b.id))}
          onChange={(fn, note) => save(fn(blocks), note)} />)}
        {!ro && blocks.length > 0 && <div className="rb-noprint" style={{ gridColumn: "span 12" }}><button className="btn" onClick={() => add("chart")}>{Icon.plus} Add a card</button></div>}
        {!ro && !blocks.length && <div className="card rb-start rb-noprint" style={{ gridColumn: "span 12" }}>
          <h2 className="section">Start your report</h2>
          <p className="muted text-sm">A report is a page of cards: charts, tables, single numbers, notes and section titles. Add as many as you like, then drag them into place and change their widths.</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={() => add("chart")}>{Icon.plus} New card</button>
            <button className="btn" onClick={() => setDialog("cards")}>Add one of my saved cards</button>
            <button className="btn" onClick={() => add("heading")}>Add a section title</button>
            <button className="btn" onClick={() => add("text")}>Add a note</button>
          </div>
          {canAi && <p className="muted text-xs">Or type what you want in the AI box above, like &quot;sales, orders and ad spend for this week, plus my top products&quot;.</p>}
        </div>}
        {!blocks.length && ro && <div className="card panel-body muted" style={{ gridColumn: "span 12" }}>This report is empty.</div>}
      </div>
      {dialog === "share" && <ShareDialog report={report} onClose={() => { setDialog(null); router.refresh(); }} />}
      {dialog === "versions" && <Versions id={report.id} canRestore={!ro} onClose={() => setDialog(null)} onRestored={() => { setDialog(null); router.refresh(); }} />}
      {dialog === "template" && <TemplateDialog id={report.id} onClose={() => setDialog(null)} />}
      {dialog === "cards" && <CardPicker reportId={report.id} onClose={() => setDialog(null)} onAdded={() => { setDialog(null); router.refresh(); }} />}
      <button className="rb-exit btn" onClick={() => { document.documentElement.classList.remove("rb-present"); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }}>Exit full screen</button>
      <PresentKeys />
    </div>
  );
}

function PresentKeys() {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") document.documentElement.classList.remove("rb-present"); };
    const f = () => { if (!document.fullscreenElement) document.documentElement.classList.remove("rb-present"); };
    addEventListener("keydown", k); document.addEventListener("fullscreenchange", f);
    return () => { removeEventListener("keydown", k); document.removeEventListener("fullscreenchange", f); document.documentElement.classList.remove("rb-present"); };
  }, []);
  return null;
}

const withoutEdit = (sp: URLSearchParams | ReturnType<typeof useSearchParams>) => { const u = new URLSearchParams(sp.toString()); u.delete("edit"); u.delete("ai"); u.delete("new"); u.delete("tab"); u.delete("show"); return u.toString(); };
// AI questions handed from the report page to the builder (kept in this tab only).
const keepNote = (id: string, n: AiNote) => { try { sessionStorage.setItem(`rb-ai:${id}`, JSON.stringify(n)); } catch { /* private mode */ } };
function readNote(id: string): AiNote | null {
  try { const v = sessionStorage.getItem(`rb-ai:${id}`); if (v) { sessionStorage.removeItem(`rb-ai:${id}`); return JSON.parse(v); } } catch { /* ignore */ }
  return null;
}

function BlockCard({ b, ro, onEdit, dragging, setDragging, onChange, onHome, onSaveCard }: { b: Block; ro: boolean; onHome: () => void; onSaveCard: () => void; onEdit: () => void; dragging: string | null; setDragging: (s: string | null) => void; onChange: (fn: (bs: Block[]) => Block[], note?: string) => void }) {
  const { ctx } = useReports();
  const res = useChart(b.kind === "chart" ? b.spec : undefined, ctx);
  const [point, setPoint] = useState<PointClick | null>(null);
  const [over, setOver] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(b.text ?? "");
  const box = useRef<HTMLDivElement>(null);
  const dnd = ro ? {} : {
    onDragOver: (e: React.DragEvent) => { if (dragging && dragging !== b.id) { e.preventDefault(); setOver(true); } }, onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); const from = dragging; setDragging(null); if (!from || from === b.id) return;
      onChange((bs) => { const mv = bs.find((x) => x.id === from); if (!mv) return bs; const rest = bs.filter((x) => x.id !== from); rest.splice(rest.findIndex((x) => x.id === b.id), 0, mv); return rest; }, "Moved a block"); },
  };
  const title = b.spec?.title || "Chart";
  const menu = <Menu label={Icon.dots} btn="Block options" className="ui-icon-btn rb-noprint">{(c) => <>
    {b.kind === "chart" && !ro && <Item onClick={() => { c(); onEdit(); }}>Edit chart</Item>}
    {b.kind === "chart" && <Item onClick={() => { c(); onHome(); }}>Add to Home</Item>}
    {b.kind === "chart" && <Item onClick={() => { c(); onSaveCard(); }}>Save to My cards</Item>}
    {b.kind !== "chart" && !ro && <Item onClick={() => { c(); setEditing(true); }}>Edit text</Item>}
    {!ro && <Item onClick={() => { c(); onChange((bs) => { const i = bs.findIndex((x) => x.id === b.id); return [...bs.slice(0, i + 1), { ...JSON.parse(JSON.stringify(b)), id: uid() }, ...bs.slice(i + 1)]; }, `Copied "${title}"`); }}>Duplicate</Item>}
    {!ro && <><div className="rb-sep" /><div className="rb-wrow"><span className="muted text-xs">Width</span>{WIDTHS.map(([w, l]) => <button key={w} className={`rb-wbtn ${b.w === w ? "on" : ""}`} onClick={() => onChange((bs) => bs.map((x) => (x.id === b.id ? { ...x, w } : x)), "Changed a block's width")}>{l}</button>)}</div><div className="rb-sep" /></>}
    {b.kind === "chart" && res.view && <><Item onClick={() => { c(); downloadText(`${title}.csv`, toCsv(res.view!)); }}>Download CSV</Item>
      <Item onClick={() => { c(); downloadPng(box.current, title); }}>Download picture</Item></>}
    {!ro && <Item danger onClick={() => { c(); onChange((bs) => bs.filter((x) => x.id !== b.id), `Removed "${b.kind === "chart" ? title : b.text?.slice(0, 40) ?? "block"}"`); say("Block removed. Version history has the old layout."); }}>Remove</Item>}</>}</Menu>;
  const saveText = () => { onChange((bs) => bs.map((x) => (x.id === b.id ? { ...x, text: draft } : x)), "Changed a note"); setEditing(false); };
  const editor = <div className="flex flex-col gap-2"><textarea className="input rb-textarea" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={b.kind === "heading" ? 1 : 3} /><div className="flex gap-2"><button className="btn btn-primary" onClick={saveText}>Save</button><button className="btn" onClick={() => { setDraft(b.text ?? ""); setEditing(false); }}>Cancel</button></div></div>;
  const grip = !ro && <span className="rb-bgrip" draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", b.id); setDragging(b.id); }} onDragEnd={() => setDragging(null)} title="Drag to move">{Icon.grip}</span>;
  if (b.kind === "heading") return <div className={`rb-block heading ${over ? "over" : ""}`} style={{ gridColumn: `span ${b.w}` }} {...dnd}>{grip}{editing ? <div className="flex-1">{editor}</div> : <h2 className="rb-h2" onDoubleClick={() => !ro && setEditing(true)}>{b.text}</h2>}{menu}</div>;
  return (
    <div ref={box} id={`rb-${b.id}`} className={`rb-block card ${over ? "over" : ""} ${dragging === b.id ? "moving" : ""}`} style={{ gridColumn: `span ${b.w}` }} {...dnd}>
      <div className="rb-block-h">
        {grip}
        <div className="min-w-0 flex-1">{b.kind === "chart" ? <button className="rb-btitle truncate" onClick={onEdit} title={ro ? title : "Edit this chart"}>{title}</button> : <span className="rb-btitle muted">Note</span>}</div>
        {menu}
      </div>
      {b.kind === "text" ? (editing ? editor : <p className="rb-note" onDoubleClick={() => !ro && setEditing(true)} title={ro ? undefined : "Double-click to edit"}>{b.text}</p>)
        : res.error ? <div className="rb-empty rb-err" style={{ height: 160 }}>{res.error}</div>
        : res.view && b.spec ? <div className={res.loading ? "rb-loading" : ""}><ChartView spec={b.spec} view={res.view} height={b.w <= 4 ? 230 : 260} onPoint={(p) => setPoint(p)} compareLabel={compareName(ctx)} /></div>
        : <div className="rb-skel" style={{ height: b.spec?.chart === "number" ? 70 : b.w <= 4 ? 230 : 260 }} />}
      {res.view?.notes.map((n) => <div key={n} className="muted text-xs mt-1">{n}</div>)}
      {point && res.view && b.spec && <BehindDrawer spec={b.spec} view={res.view} point={point} ctx={ctx} onClose={() => setPoint(null)} />}
    </div>
  );
}

function Versions({ id, canRestore, onClose, onRestored }: { id: string; canRestore: boolean; onClose: () => void; onRestored: () => void }) {
  const [v, setV] = useState<{ id: string; at: string; by: string; note: string }[] | null>(null);
  useEffect(() => { listVersions(id).then((r) => (r.ok ? setV(r.versions) : say(r.error))); }, [id]);
  return <Modal title="Version history" onClose={onClose}><div className="panel-body">
    {!v ? <div className="rb-skel" style={{ height: 120 }} /> : <ul className="rb-versions">{v.map((x, i) => <li key={x.id}><div><b>{x.note}</b><div className="muted text-xs">{when(x.at)} · {x.by}</div></div>
      {i > 0 && canRestore ? <button className="btn" onClick={async () => { const r = await restoreVersion(id, x.id); if (r.ok) { say(`Went back to the version from ${when(x.at)}. The newer one is still in history.`); onRestored(); } else say(r.error); }}>Go back to this</button> : i === 0 ? <span className="muted text-xs">Current</span> : null}</li>)}</ul>}
  </div></Modal>;
}

/** Pick one of your saved cards to add (as a copy) at the bottom of this report. */
function CardPicker({ reportId, onClose, onAdded }: { reportId: string; onClose: () => void; onAdded: () => void }) {
  const [cards, setCards] = useState<{ id: string; name: string; block: Block }[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { listCards().then((r) => (r.ok ? setCards(r.cards) : say(r.error))); }, []);
  const list = (cards ?? []).filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));
  return <Modal title="Add one of my saved cards" onClose={onClose}><div className="panel-body space-y-3">
    {!cards ? <div className="rb-skel" style={{ height: 120 }} />
      : !cards.length ? <p className="muted text-sm">You haven&apos;t saved any cards yet. Make one with New card on the Reports page, or use Save to My cards in any chart&apos;s menu.</p>
      : <><input className="input w-full" placeholder="Search my cards" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Search my cards" />
        <ul className="rb-pick">{list.map((c) => <li key={c.id}><button className="ui-option" disabled={busy} onClick={async () => { setBusy(true); const r = await cardToReport(c.id, reportId); setBusy(false); if (r.ok) { say(`Added "${c.name}" at the bottom.`); onAdded(); } else say(r.error); }}>
          <span className="truncate">{c.name}</span></button></li>)}{!list.length && <li className="muted text-sm">No card matches.</li>}</ul></>}
  </div></Modal>;
}

function TemplateDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState("");
  return <Modal title="Save as a template" onClose={onClose}><div className="panel-body space-y-3">
    <p className="muted text-sm">Everyone on the team will see it under Templates and can start a report from it. Your report stays as it is.</p>
    <label className="rb-field">What it&apos;s for (optional)<input className="input" value={d} onChange={(e) => setD(e.target.value)} placeholder="e.g. Monday check of sales and ads" /></label>
  </div><div className="rb-mfoot"><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary ml-2" onClick={async () => { const r = await saveAsTemplate(id, d); say(r.ok ? "Saved. It's under Templates on the Reports page." : r.error); onClose(); }}>Save template</button></div></Modal>;
}
