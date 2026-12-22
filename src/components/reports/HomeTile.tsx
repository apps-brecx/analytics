"use client";
// A chart from a custom report or a saved card, drawn on Home. The link opens it; the numbers use Home's dates.
import Link from "next/link";
import { Panel } from "@/components/Panel";
import type { HomeReport } from "@/lib/reports/home";
import { toView } from "@/lib/reports/view";
import type { ChartSpec } from "@/lib/reports/blocks";
import { ChartView } from "./charts";
import { useChart, type Ctx } from "./data";

export function HomeReportTile({ r, editing }: { r: HomeReport | undefined; editing: boolean }) {
  if (!r) return <Panel title="Chart" pad><div className="rb-skel" style={{ height: 200 }} /></Panel>;
  const view = r.result ? toView(r.result) : null;
  const right = !editing && r.spec && <Link href={r.href} className="ui-link text-xs">{r.open}</Link>;
  return (
    <Panel title={r.title} pad right={right}>
      {view && r.spec ? <ChartView spec={r.spec} view={view} height={r.spec.chart === "number" ? undefined : 240} compareLabel="the previous period" />
        : <div className="hb-chart-empty" style={{ height: 120 }}>{r.error}</div>}
      {view?.notes.map((n) => <p key={n} className="hb-chart-note">{n}</p>)}
    </Panel>
  );
}

/** A saved card that isn't on the saved Home yet (picked in Customize): its numbers are fetched here. */
export function CardPreview({ card, ctx }: { card: { name: string; spec: ChartSpec } | undefined; ctx: Ctx }) {
  const res = useChart(card?.spec, ctx);
  if (!card) return <Panel title="Saved card" pad><div className="hb-chart-empty" style={{ height: 120 }}>This card was deleted. Remove it with Customize.</div></Panel>;
  return (
    <Panel title={card.name} pad>
      {res.view ? <ChartView spec={card.spec} view={res.view} height={card.spec.chart === "number" ? undefined : 240} compareLabel="the previous period" />
        : res.error ? <div className="hb-chart-empty" style={{ height: 120 }}>{res.error}</div> : <div className="rb-skel" style={{ height: card.spec.chart === "number" ? 70 : 240 }} />}
    </Panel>
  );
}
