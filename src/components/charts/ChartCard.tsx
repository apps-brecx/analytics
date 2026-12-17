"use client";
// A breakdown card of fixed size: title + info icon + a short summary on the right, the chart, and a footer line.
// Put cards in a grid (e.g. "grid gap-3 md:grid-cols-2 xl:grid-cols-3") and every card is the same height.
import type { ReactNode } from "react";
import { InfoTip } from "@/components/ui/InfoTip";

export function ChartCard({ title, info, summary, foot, top = false, children }: {
  title: string; info: string; summary?: ReactNode; foot?: ReactNode;
  /** Chart sits at the top of the card (lists) instead of the bottom (columns). */
  top?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="card flush min-w-0 bx-card">
      <div className="panel-head">
        <h2 className="section">{title}<InfoTip text={info} label={title} /></h2>
        {summary != null && <span className="muted truncate text-xs">{summary}</span>}
      </div>
      <div className={`bx-body${top ? " top" : ""}`}>{children}</div>
      {foot != null && <div className="bx-foot">{foot}</div>}
    </section>
  );
}
