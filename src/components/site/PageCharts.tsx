// Charts for Website > Pages (server-rendered, plain HTML so they print and read on phones).
import { Delta, type Good } from "@/components/Card";
import { InfoTip } from "@/components/ui/InfoTip";
import type { TermKey } from "@/lib/glossary";

const pct = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;

export type Step = { label: string; n: number; prev?: number | null; info?: string };

/**
 * What visitors did on the page, as steps: each bar is the share of the page's visits that did it.
 * `total` is the page's visits; `prevTotal` the same for the comparison dates (to show the change in points).
 */
export function PageSteps({ steps, total, prevTotal }: { steps: Step[]; total: number; prevTotal?: number | null }) {
  return (
    <div className="pg-steps" role="list">
      {steps.map((s) => {
        const r = total ? s.n / total : 0;
        const was = prevTotal && s.prev != null ? s.prev / prevTotal : null;
        return (
          <div key={s.label} className="pg-step" role="listitem">
            <div className="pg-step-name">{s.label}{s.info && <InfoTip text={s.info} label={s.label} />}</div>
            <div className="pg-step-bar"><span style={{ width: `${Math.max(r > 0 ? 0.6 : 0, r * 100)}%` }} /></div>
            <div className="pg-step-pct">{pct(r)}</div>
            <div className="pg-step-n">{s.n.toLocaleString()}</div>
            <div className="pg-step-d">{was != null ? <Delta value={r} prev={was} pts /> : null}</div>
          </div>
        );
      })}
    </div>
  );
}

/** One plain sentence with its number: "25% added to cart on this page". */
export function KeyLine({ value, text, sub, info, prev, good = "up", pts = true, fmt = pct }: {
  value: number | null; text: string; sub?: string; info?: TermKey; prev?: number | null; good?: Good; pts?: boolean; fmt?: (v: number) => string;
}) {
  return (
    <div className="pg-key">
      <div className="pg-key-top">
        <span className="pg-key-v">{value == null ? "–" : fmt(value)}</span>
        <span className="pg-key-t">{text}{info && <InfoTip term={info} />}</span>
      </div>
      <div className="pg-key-sub">
        {value != null && prev != null && <><Delta value={value} prev={prev} pts={pts} good={good} /><span className="muted"> vs {fmt(prev)}</span>{sub ? <span className="muted"> · </span> : null}</>}
        {sub && <span className="muted">{sub}</span>}
      </div>
    </div>
  );
}

/**
 * How far down the page people got, drawn like the page itself: top at the top, bottom at the bottom.
 * Each row is the share of visits that reached at least that far. The biggest drop between two rows is marked.
 */
export function ScrollDepth({ all, mobile, desktop }: { all: number[]; mobile?: number[]; desktop?: number[] }) {
  let drop = 1, dropAt = 1;
  let best = -1;
  for (let i = 1; i < all.length; i++) { const d = all[i - 1] - all[i]; if (d > best) { best = d; drop = d; dropAt = i; } }
  const label = (i: number) => (i === 0 ? "Top of page" : i === 10 ? "Bottom" : `${i * 10}% down`);
  return (
    <div className="pg-scroll" role="table" aria-label="How far down the page visitors got">
      <div className="pg-scroll-row pg-scroll-head" role="row">
        <span role="columnheader">How far down</span><span role="columnheader">Visitors who got this far</span>
        <span role="columnheader" className="r">All</span>{mobile && <span role="columnheader" className="r">Phone</span>}{desktop && <span role="columnheader" className="r">Desktop</span>}
      </div>
      {all.map((v, i) => (
        <div key={i} className={`pg-scroll-row${i === dropAt ? " drop" : ""}`} role="row">
          <span role="cell" className="pg-scroll-lbl">{label(i)}</span>
          <span role="cell" className="pg-scroll-bar">
            <span style={{ width: `${v * 100}%`, opacity: 0.35 + v * 0.65 }} />
            {i === dropAt && best > 0 && <em>Biggest drop: {pct(drop)} of visitors stop before here</em>}
          </span>
          <span role="cell" className="r tabular-nums font-medium">{pct(v)}</span>
          {mobile && <span role="cell" className="r muted tabular-nums">{pct(mobile[i] ?? 0)}</span>}
          {desktop && <span role="cell" className="r muted tabular-nums">{pct(desktop[i] ?? 0)}</span>}
        </div>
      ))}
    </div>
  );
}

/** The step where half the visitors had stopped: "Half of visitors stop before 30% of the page". */
export function halfwayPoint(reached: number[]): number | null {
  for (let i = 1; i < reached.length; i++) if (reached[i] < 0.5) return i * 10;
  return reached.length ? 100 : null;
}
