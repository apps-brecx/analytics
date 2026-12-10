import Link from "next/link";

type Leaver = { path: string; n: number };

/** The funnel as a shape: how many people make it to each stage, and where the rest were last seen. */
export function FunnelViz({ stages, counts, leavers, sessionsHref }: { stages: string[]; counts: number[]; leavers: Leaver[][]; sessionsHref: (stage: number, path?: string) => string }) {
  const top = counts[0] || 1;
  const h = counts.map((c) => Math.max(2.5, (c / top) * 100));
  const lost = counts.map((c, i) => (i < counts.length - 1 ? c - counts[i + 1] : 0));
  const lostRate = counts.map((c, i) => (c ? lost[i] / c : 0));
  // the stage that loses the largest share of the people who reached it (ignoring tiny stages)
  let worst = 0;
  lostRate.forEach((r, i) => { if (i < counts.length - 1 && counts[i] >= 20 && r > lostRate[worst]) worst = i; });
  const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[860px]" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
        {stages.map((label, i) => (
          <div key={label} className="px-1 pb-2 text-center">
            <div className="muted text-xs">{label}</div>
            <div className="text-xl font-semibold tabular-nums">{counts[i].toLocaleString()}</div>
            <div className="muted text-xs tabular-nums">{i === 0 ? "all visits" : `${pct(counts[i] / top)} of visits`}</div>
          </div>
        ))}
        {stages.map((label, i) => {
          const a = h[i], b = i < h.length - 1 ? h[i + 1] : h[i];
          return (
            <svg key={label} viewBox="0 0 100 100" preserveAspectRatio="none" className="block h-36 w-full" aria-hidden>
              <rect x="0" y="0" width="100" height="100" fill="var(--grid)" opacity="0.55" />
              <polygon points={`0,${50 - a / 2} 62,${50 - a / 2} 100,${50 - b / 2} 100,${50 + b / 2} 62,${50 + a / 2} 0,${50 + a / 2}`} fill="var(--series-1)" />
              {i > 0 && <line x1="0" x2="0" y1="0" y2="100" stroke="var(--surface-1)" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
            </svg>
          );
        })}
        {stages.map((label, i) => (
          <div key={label} className="px-2 pt-3 text-xs">
            {i < stages.length - 1 ? (
              <div className={`rounded-lg border p-2 ${i === worst ? "border-[var(--st-critical)]" : "border-[var(--border)]"}`}>
                <div className="flex items-baseline justify-between gap-1">
                  <span className={`font-semibold tabular-nums ${i === worst ? "text-[var(--bad-text)]" : ""}`}>↓ {lost[i].toLocaleString()} left</span>
                  <span className="muted tabular-nums">{pct(lostRate[i])}</span>
                </div>
                <div className="mt-1 flex h-2 overflow-hidden rounded bg-[var(--grid)]" title={`${pct(1 - lostRate[i])} continued, ${pct(lostRate[i])} left`}>
                  <div style={{ width: `${(1 - lostRate[i]) * 100}%`, background: "var(--series-1)" }} />
                </div>
                <div className="muted mt-1">{pct(1 - lostRate[i])} carried on</div>
                {i === worst && <div className="mt-1 font-medium text-[var(--bad-text)]">■ Biggest drop</div>}
                {leavers[i]?.length > 0 && (
                  <div className="mt-2 space-y-0.5 border-t border-[var(--grid)] pt-1.5 text-left">
                    <div className="muted">Last seen on</div>
                    {leavers[i].map((l) => (
                      <Link key={l.path} href={sessionsHref(i, l.path)} className="flex justify-between gap-2 hover:underline" title={`Watch visits that ended on ${l.path}`}>
                        <span className="truncate">{l.path}</span><span className="muted tabular-nums">{l.n.toLocaleString()}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-[var(--border)] p-2 text-left">
                <div className="font-semibold">● {pct(counts[i] / top)} of visits bought</div>
                <Link href={sessionsHref(i)} className="muted hover:underline">Watch buyers&apos; visits →</Link>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
