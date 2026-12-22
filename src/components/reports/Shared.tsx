"use client";
// The charts of a report opened by a share link: worked out on the server, drawn here, nothing clickable behind them.
import React from "react";
import type { Block } from "@/lib/reports/blocks";
import { autoTitle } from "@/lib/reports/blocks";
import type { Result } from "@/lib/reports/engine";
import { toView } from "@/lib/reports/view";
import { ChartView } from "./charts";

export function SharedReport({ blocks, results }: { blocks: Block[]; results: Record<string, Result | { error: string }> }) {
  return <div className="rb-grid">{blocks.map((b) => {
    if (b.kind === "heading") return <div key={b.id} className="rb-block heading" style={{ gridColumn: `span ${b.w}` }}><h2 className="rb-h2">{b.text}</h2></div>;
    if (b.kind === "text") return <div key={b.id} className="rb-block card" style={{ gridColumn: `span ${b.w}` }}><p className="rb-note">{b.text}</p></div>;
    const r = results[b.id];
    const view = r && !("error" in r) ? toView(r) : null;
    return <div key={b.id} className="rb-block card" style={{ gridColumn: `span ${b.w}` }}>
      <div className="rb-block-h"><span className="rb-btitle truncate">{b.spec?.title || (b.spec ? autoTitle(b.spec) : "")}</span></div>
      {view && b.spec ? <ChartView spec={b.spec} view={view} height={b.w <= 4 ? 230 : 260} compareLabel="the previous period" /> : <div className="rb-empty rb-err" style={{ height: 160 }}>{r && "error" in r ? r.error : "This chart couldn't load."}</div>}
      {view?.notes.map((n) => <div key={n} className="muted text-xs mt-1">{n}</div>)}
    </div>;
  })}</div>;
}
