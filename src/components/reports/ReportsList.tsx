"use client";
// The Reports page: your reports, ones shared with you, templates, and an AI bar that starts a report from a sentence.
import React, { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { autoTitle, type Block } from "@/lib/reports/blocks";
import type { ReportCard } from "@/lib/reports/store";
import { TEMPLATES } from "@/lib/reports/templates";
import { createReport, deleteReport, duplicateReport, markReport } from "@/app/actions/reports";
import { AiBar } from "./Builder";
import { askAi } from "./data";
import { useReports, useTopBar } from "./ctx";
import { Icon, say, uid } from "./bits";

type Tab = "mine" | "shared" | "templates";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

export function ReportsList({ reports, deleted }: { reports: ReportCard[]; deleted: { id: string; name: string }[] }) {
  const { ctx, canAi } = useReports();
  const router = useRouter(), sp = useSearchParams();
  const top = useTopBar();
  const [tab, setTab] = useState<Tab>("mine");
  const [q, setQ] = useState(""); const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [stars, setStars] = useState<Record<string, boolean>>({});
  const keep = () => { const u = new URLSearchParams(sp.toString()); u.delete("edit"); u.delete("ai"); u.delete("new"); return u.toString(); };
  const open = (id: string, extra = "") => router.push(`/reports/${id}?${keep()}${extra}`);
  const mine = reports.filter((r) => r.mine && !r.isTemplate), shared = reports.filter((r) => !r.mine && !r.isTemplate), teamTemplates = reports.filter((r) => r.isTemplate);
  const folders = [...new Set(mine.map((r) => r.folder).filter(Boolean))];
  const starOf = (r: ReportCard) => stars[r.id] ?? r.starred;
  const list = (tab === "mine" ? mine : shared).filter((r) => (!q || r.name.toLowerCase().includes(q.toLowerCase())) && (!folder || r.folder === folder)).sort((a, b) => Number(starOf(b)) - Number(starOf(a)));

  // A new report opens as an empty page with buttons to add cards, so it's clear it holds many of them.
  const newReport = async () => { const r = await createReport({}); if (r.ok) open(r.id); else say(r.error); };
  const fromTemplate = async (key: string) => { const r = await createReport({ template: key }); if (r.ok) open(r.id); else say(r.error); };
  const copy = async (id: string) => { const r = await duplicateReport(id); if (r.ok) open(r.id); else say(r.error); };
  async function fromSentence(text: string) {
    setBusy(true);
    try {
      const r = await askAi(text, null, "reports", ctx);
      const dates = { range: r.dates, compare: r.compare };
      if (r.action === "template" && r.template) {
        const c = await createReport({ template: r.template });
        if (!c.ok) { say(c.error); return; }
        say(r.steps[0] ?? "Made a report from a template.");
        top({ ...dates, path: `/reports/${c.id}`, extra: { edit: null, ai: null } });
        return;
      }
      if (r.action === "chart" && r.spec) {
        const b: Block = { id: uid(), kind: "chart", w: 12, spec: { ...r.spec, title: r.spec.title || autoTitle(r.spec) } };
        const c = await createReport({ name: b.spec!.title, blocks: [b], note: `AI built it from: "${text}"`.slice(0, 200) });
        if (!c.ok) { say(c.error); return; }
        try { sessionStorage.setItem(`rb-ai:${b.id}`, JSON.stringify({ text, steps: r.steps, ask: r.ask, prev: null })); } catch { /* private mode */ }
        top({ ...dates, path: `/reports/${c.id}`, extra: { edit: b.id, ai: null, new: "1" } });
        return;
      }
      if (r.dates || r.compare) top(dates);
      say(r.steps[0] ?? r.problems[0] ?? "Couldn't set that up. Try saying it another way, or start with New report.");
    } catch (e) { say((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="page-head"><h1 className="page">Reports</h1><span className="muted">Build any chart or table from any number, save it, share it.</span></div>
      {canAi && <AiBar busy={busy} placeholder='Describe a report and AI builds it: "sales of my top 4 products over the last 7 days, together and apart"' onAsk={fromSentence}
        examples={["sales of my 4 best sellers over the last 7 days, together and apart", "build me a Monday morning report", "ad spend vs ROAS by platform, last 30 days", "conversion by device this month"]} />}
      <div className="rb-toolbar">
        <div className="tabs" role="tablist">{([["mine", `My reports (${mine.length})`], ["shared", `Shared with me (${shared.length})`], ["templates", `Templates (${TEMPLATES.length + teamTemplates.length})`]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l}</button>)}</div>
        <div className="ml-auto flex items-center gap-2">
          {tab !== "templates" && <input className="input" placeholder="Search reports" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} aria-label="Search reports" />}
          {tab !== "templates" && <button className="btn" onClick={() => setTab("templates")}>Start from a template</button>}
          <button className="btn btn-primary" onClick={newReport}>{Icon.plus} New report</button>
        </div>
      </div>
      {tab === "mine" && folders.length > 0 && <div className="flex flex-wrap gap-2"><button className={`rb-pill btn ${!folder ? "on" : ""}`} onClick={() => setFolder("")}>All</button>{folders.map((f) => <button key={f} className={`rb-pill btn ${folder === f ? "on" : ""}`} onClick={() => setFolder(f)}>{f}</button>)}</div>}
      {tab === "templates" ? <div className="rb-cards">
        {TEMPLATES.map((t) => <div key={t.key} className="card rb-rcard"><Thumb blocks={t.blocks()} /><div className="rb-rcard-b"><b>{t.name}</b><div className="muted text-xs">{t.desc}</div><div className="mt-2"><button className="btn btn-sm" onClick={() => fromTemplate(t.key)}>Use this template</button></div></div></div>)}
        {teamTemplates.map((t) => <div key={t.id} className="card rb-rcard"><Thumb blocks={t.blocks} /><div className="rb-rcard-b"><b>{t.name}</b><div className="muted text-xs">{t.description || "Saved by the team"}{t.ownerName ? ` · by ${t.ownerName}` : ""}</div>
          <div className="mt-2 flex gap-2"><button className="btn btn-sm" onClick={() => copy(t.id)}>Use this template</button>{t.mine && <button className="ui-link text-xs" onClick={async () => { const r = await deleteReport(t.id); if (r.ok) router.refresh(); else say(r.error); }}>Remove</button>}</div></div></div>)}
      </div>
        : list.length ? <div className="rb-cards">{list.map((r) => <Link key={r.id} href={`/reports/${r.id}?${keep()}`} className="card rb-rcard"><Thumb blocks={r.blocks} /><div className="rb-rcard-b">
            <div className="flex items-center gap-1"><b className="truncate flex-1">{r.name}</b><button className="ui-icon-btn" aria-label={starOf(r) ? "Unstar" : "Star"} onClick={(e) => { e.preventDefault(); const v = !starOf(r); setStars({ ...stars, [r.id]: v }); markReport(r.id, { starred: v }); }}>{Icon.star(starOf(r))}</button></div>
            <div className="muted text-xs">{r.mine ? "You" : r.ownerName ?? "A teammate"} · {day(r.updatedAt)} · {r.blocks.length} block{r.blocks.length === 1 ? "" : "s"}</div>
            <div className="rb-tags">{r.pinned && <span className="rb-tag">In my menu</span>}{r.team !== "none" && <span className="rb-tag">Team can {r.team}</span>}{!r.mine && r.role === "edit" && <span className="rb-tag">You can edit</span>}{r.link && <span className="rb-tag">Link on</span>}{r.schedules.length > 0 && <span className="rb-tag">Emailed {r.schedules[0]}</span>}{r.alerts > 0 && <span className="rb-tag">{r.alerts} alert{r.alerts > 1 ? "s" : ""}</span>}{r.folder && <span className="rb-tag">Folder: {r.folder}</span>}</div>
          </div></Link>)}</div>
        : <div className="card panel-body muted">{tab === "mine" ? (q ? "No report matches." : "No reports yet. A report is a page of charts, tables and numbers. Press New report to start an empty one and add cards, pick a ready-made one under Templates, or describe one in the AI box above.") : "Nothing shared with you yet."}</div>}
      {tab === "mine" && deleted.length > 0 && <div className="muted text-xs">Deleted in the last 30 days: {deleted.map((d, i) => <React.Fragment key={d.id}>{i ? ", " : ""}<Link className="ui-link" href={`/reports/${d.id}?${keep()}`}>{d.name}</Link></React.Fragment>)}</div>}
    </div>
  );
}

export function Thumb({ blocks }: { blocks: Block[] }) {
  return <div className="rb-thumb">{blocks.slice(0, 8).map((b, i) => <div key={i} className={`rb-thumb-b ${b.kind}`} style={{ gridColumn: `span ${b.w}` }}>{b.kind === "chart" && <svg viewBox="0 0 40 16" preserveAspectRatio="none" aria-hidden><path d={b.spec?.chart === "number" ? "M6 9h14" : b.spec?.chart === "table" ? "M3 5h34M3 9h34M3 13h34" : b.spec?.chart === "bars" || b.spec?.chart === "stacked" || b.spec?.chart === "combo" ? "M6 15V8M13 15V5M20 15V9M27 15V4M34 15V7" : "M2 13L10 8L17 10L25 4L32 6L38 3"} stroke="var(--series-1)" strokeWidth={b.spec?.chart === "bars" || b.spec?.chart === "stacked" || b.spec?.chart === "combo" ? 3 : 1.4} fill="none" /></svg>}</div>)}</div>;
}
