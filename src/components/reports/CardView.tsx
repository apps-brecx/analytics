"use client";
import { PageTitle } from "@/components/PageTitle";
// One saved card (My cards): build or change it in the builder, then put it in a report (an existing one or a new
// one) or on Home. Cards are private to the person who saved them.
import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Chevron } from "@/components/ui/Popover";
import { emptySpec, type Block } from "@/lib/reports/blocks";
import type { SavedCardRow } from "@/lib/reports/store";
import { toCsv } from "@/lib/reports/view";
import { cardToHome, cardToReport, deleteCard, saveCard } from "@/app/actions/reports";
import { BehindDrawer, Builder, type AiNote, type ReportRef } from "./Builder";
import { ChartView, type PointClick } from "./charts";
import { useChart } from "./data";
import { compareName, useReports } from "./ctx";
import { Icon, Item, Menu, ReportItems, downloadPng, downloadText, say, uid } from "./bits";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const keepQs = (sp: URLSearchParams | ReturnType<typeof useSearchParams>, drop = ["edit", "ai", "new", "saved", "tab", "show"]) => { const u = new URLSearchParams(sp.toString()); drop.forEach((k) => u.delete(k)); return u.toString(); };

/** A chart the AI on the Reports page made, handed to the new-card builder (this tab only). */
export function handNewCard(block: Block, note: AiNote | null) { try { sessionStorage.setItem("rb-newcard", JSON.stringify({ block, note })); } catch { /* private mode */ } }
function takeNewCard(): { block: Block; note: AiNote | null } | null {
  try { const v = sessionStorage.getItem("rb-newcard"); if (v) { sessionStorage.removeItem("rb-newcard"); return JSON.parse(v); } } catch { /* ignore */ }
  return null;
}

/** "Add to report" menu: every report you can change, plus a new report made from this card. */
export function AddToReport({ cardId, reports, className = "btn", label }: { cardId: string; reports: ReportRef[]; className?: string; label?: React.ReactNode }) {
  const router = useRouter(), sp = useSearchParams();
  const put = async (reportId: string | null) => {
    const r = await cardToReport(cardId, reportId);
    if (!r.ok) { say(r.error); return; }
    const go = () => router.push(`/reports/${r.reportId}?${keepQs(sp)}&show=${r.blockId}`);
    if (!reportId) { go(); return; }
    say(`Added to "${r.name}".`, { text: "Open report", go });
  };
  return <Menu label={label ?? <>Add to report <Chevron /></>} btn="Add to report" className={className}>{(c) => <ReportItems reports={reports} pick={(id) => { c(); put(id); }} />}</Menu>;
}

/** Puts a saved card on Home and says so, with a link straight to it. */
export function useCardToHome() {
  const router = useRouter(), sp = useSearchParams();
  return async (id: string) => {
    const r = await cardToHome(id);
    if (!r.ok) { say(r.error); return; }
    say(r.already ? "It's already on your Home." : "Added to your Home.", { text: "See it on Home", go: () => router.push(`/?${keepQs(sp)}&show=${r.homeId}`) });
  };
}

export function CardView({ card, edit, reports }: { card: (SavedCardRow & { deleted: boolean }) | null; edit: boolean; reports: ReportRef[] }) {
  const { ctx } = useReports();
  const router = useRouter(), sp = useSearchParams();
  const qs = keepQs(sp);
  const [handed] = useState(() => (card ? null : takeNewCard()));
  const [point, setPoint] = useState<PointClick | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const toHome = useCardToHome();
  const block = card?.block;
  const res = useChart(edit ? undefined : block?.spec, ctx);

  if (edit) {
    const b: Block = card?.block ?? handed?.block ?? { id: uid(), kind: "chart", w: 6, spec: emptySpec() };
    return <Builder key={card?.id ?? "new"} backLabel={card?.name ?? "Reports"} block={b} startAi={handed?.note ?? null} saveLabel="Save card" reports={reports} onDone={async (nb, then) => {
      if (!nb) { router.push(card ? `/reports/cards/${card.id}?${qs}` : `/reports/cards?${qs}`); return; }
      const r = await saveCard(card?.id ?? null, nb);
      if (!r.ok) { say(r.error); return; }
      // The card is saved either way; then go straight to where it was put, so it's plain to see that it worked.
      if (then?.to === "home") {
        const h = await cardToHome(r.id);
        if (h.ok) { say(h.already ? "Card saved. It's already on your Home." : "Added to your Home. It's also saved in My cards."); router.push(`/?${qs}&show=${h.homeId}`); return; }
        say(`Card saved, but not added to Home: ${h.error}`);
      } else if (then) {
        const t = await cardToReport(r.id, then.id);
        if (t.ok) { say(then.id ? `Added to "${t.name}". It's also saved in My cards.` : "Made a new report with this card. It's also saved in My cards."); router.push(`/reports/${t.reportId}?${qs}&show=${t.blockId}`); return; }
        say(`Card saved, but not added to the report: ${t.error}`);
      } else say("Card saved.");
      router.push(`/reports/cards/${r.id}?${qs}`);
    }} />;
  }
  if (!card || !block?.spec) return null;
  const spec = block.spec;

  return (
    <div className="space-y-3">
      <div className="rb-rhead">
        <Link href={`/reports/cards?${qs}`} className="muted rb-crumb">My cards</Link><span className="muted">/</span>
        <PageTitle className="truncate">{card.name}</PageTitle>
        <div className="ml-auto flex flex-wrap items-center gap-2 rb-noprint">
          <span className="muted text-xs">Only you can see your cards · saved {when(card.updatedAt)}</span>
          <button className="btn" onClick={() => router.push(`/reports/cards/${card.id}?${qs}&edit=1`)}>Edit card</button>
          <AddToReport cardId={card.id} reports={reports} />
          <button className="btn" onClick={() => toHome(card.id)}>Add to Home</button>
          <Menu label={Icon.dots} btn="More" className="ui-icon-btn">{(c) => <>
            {res.view && <><Item onClick={() => { c(); downloadText(`${card.name}.csv`, toCsv(res.view!)); }}>Download CSV</Item>
              <Item onClick={() => { c(); downloadPng(box.current, card.name); }}>Download picture</Item></>}
            <Item onClick={async () => { c(); const r = await saveCard(null, { ...block, id: uid(), spec: { ...spec, title: `${spec.title} (copy)`.slice(0, 200) } }); if (r.ok) router.push(`/reports/cards/${r.id}?${qs}`); else say(r.error); }}>Duplicate</Item>
            <Item danger onClick={async () => { c(); const r = await deleteCard(card.id); if (r.ok) { say(`Deleted "${card.name}". You can bring it back from My cards for 30 days.`); router.push(`/reports/cards?${qs}`); } else say(r.error); }}>Delete card</Item></>}</Menu>
        </div>
      </div>
      {card.deleted && <div className="rb-banner">This card is deleted and will be gone for good 30 days after it was deleted. <button className="ui-link" onClick={async () => { const r = await deleteCard(card.id, true); if (r.ok) { say("Brought back."); router.refresh(); } else say(r.error); }}>Bring it back</button></div>}
      <div ref={box} className="card rb-block">
        <div className="rb-block-h"><div className="min-w-0 flex-1"><span className="rb-btitle">{spec.title}</span></div></div>
        {res.error ? <div className="rb-empty rb-err" style={{ height: 200 }}>{res.error}</div>
          : res.view ? <div className={res.loading ? "rb-loading" : ""}><ChartView spec={spec} view={res.view} height={360} onPoint={setPoint} compareLabel={compareName(ctx)} /></div>
          : <div className="rb-skel" style={{ height: spec.chart === "number" ? 70 : 360 }} />}
        {res.view?.notes.map((n) => <div key={n} className="muted text-xs mt-1">{n}</div>)}
        {point && res.view && <BehindDrawer spec={spec} view={res.view} point={point} ctx={ctx} onClose={() => setPoint(null)} />}
      </div>
    </div>
  );
}
