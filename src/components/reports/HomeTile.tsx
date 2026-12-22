"use client";
// A chart from a custom report, drawn on Home. The title opens the report; the numbers use Home's dates.
import Link from "next/link";
import { Panel } from "@/components/Panel";
import type { HomeReport } from "@/lib/reports/home";
import { toView } from "@/lib/reports/view";
import { ChartView } from "./charts";

export function HomeReportTile({ r, editing }: { r: HomeReport | undefined; editing: boolean }) {
  if (!r) return <Panel title="Report chart" pad><div className="rb-skel" style={{ height: 200 }} /></Panel>;
  const view = r.result ? toView(r.result) : null;
  const right = !editing && r.spec && <Link href={r.href} className="ui-link text-xs">Open report</Link>;
  return (
    <Panel title={r.title} pad right={right}>
      {view && r.spec ? <ChartView spec={r.spec} view={view} height={r.spec.chart === "number" ? undefined : 240} compareLabel="the previous period" />
        : <div className="hb-chart-empty" style={{ height: 120 }}>{r.error}</div>}
      {view?.notes.map((n) => <p key={n} className="hb-chart-note">{n}</p>)}
    </Panel>
  );
}
