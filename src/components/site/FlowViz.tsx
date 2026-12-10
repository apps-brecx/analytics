import type { FlowRow } from "@/lib/site/queries";

type Kind = "page" | "left" | "checkout" | "purchased" | "more";
type Node = { col: number; key: string; label: string; n: number; kind: Kind; y: number; h: number; out: number; in: number };
const TERM: Record<string, { label: string; kind: Kind; order: number }> = {
  Purchased: { label: "Purchased", kind: "purchased", order: 1 }, Checkout: { label: "Went to checkout", kind: "checkout", order: 2 },
  More: { label: "Kept browsing", kind: "more", order: 3 }, Left: { label: "Left the site", kind: "left", order: 4 },
};
const COLOR: Record<Kind, string> = { page: "var(--series-1)", left: "var(--text-secondary)", checkout: "var(--series-3)", purchased: "var(--st-good)", more: "var(--series-7)" };
const HEAD = ["Landed on", "2nd page", "3rd page", "4th page", "Then"];

/** Page-to-page flow: where visits start, where they go next, and where they end. */
export function FlowViz({ rows }: { rows: FlowRow[] }) {
  const total = rows.reduce((a, r) => a + r.n, 0);
  if (!total) return null;
  // 1. turn each visit shape into a list of steps ending in an outcome
  const paths = rows.map((r) => {
    const more = r.pages[r.pages.length - 1] === "…more";
    const pages = (more ? r.pages.slice(0, -1) : r.pages).slice(0, 4);
    return { steps: [...pages.map((p) => `p:${p}`), `t:${more ? "More" : r.out}`], n: r.n };
  });
  // 2. keep the five biggest pages in each column, fold the rest
  for (let c = 0; c < 4; c++) {
    const size = new Map<string, number>();
    for (const p of paths) { const k = p.steps[c]; if (k?.startsWith("p:")) size.set(k, (size.get(k) ?? 0) + p.n); }
    const keep = new Set([...size.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k));
    for (const p of paths) { const k = p.steps[c]; if (k?.startsWith("p:") && !keep.has(k)) p.steps[c] = "p:Other pages"; }
  }
  // 3. nodes and links
  const nodes = new Map<string, Node>();
  const links = new Map<string, { a: string; b: string; n: number }>();
  const nodeOf = (c: number, k: string) => {
    const id = `${c}|${k}`;
    let nd = nodes.get(id);
    if (!nd) {
      const t = k.startsWith("t:") ? TERM[k.slice(2)] : null;
      nd = { col: c, key: k, label: t ? t.label : k.slice(2), n: 0, kind: t ? t.kind : "page", y: 0, h: 0, out: 0, in: 0 };
      nodes.set(id, nd);
    }
    return { id, nd };
  };
  for (const p of paths) {
    p.steps.forEach((k, c) => {
      const { id, nd } = nodeOf(c, k);
      nd.n += p.n;
      if (c > 0) { const prev = `${c - 1}|${p.steps[c - 1]}`; const lk = `${prev}>${id}`; const l = links.get(lk) ?? { a: prev, b: id, n: 0 }; l.n += p.n; links.set(lk, l); }
    });
  }
  // 4. layout
  const W = 1100, H = 400, TOP = 26, NW = 12, GAP = 9, LABEL = 150;
  const cols = [0, 1, 2, 3, 4].map((c) => [...nodes.values()].filter((x) => x.col === c).sort((a, b) => {
    const ta = a.kind === "page" ? 0 : TERM[a.key.slice(2)].order, tb = b.kind === "page" ? 0 : TERM[b.key.slice(2)].order;
    return ta - tb || (a.label === "Other pages" ? 1 : 0) - (b.label === "Other pages" ? 1 : 0) || b.n - a.n;
  })).filter((c) => c.length);
  const k = Math.min(...cols.map((c) => (H - GAP * (c.length - 1)) / c.reduce((a, x) => a + x.n, 0)));
  const colX = (c: number) => (c * (W - LABEL - NW)) / Math.max(1, cols.length - 1);
  cols.forEach((c) => { let y = TOP; c.forEach((nd) => { nd.h = Math.max(1.5, nd.n * k); nd.y = y; y += nd.h + GAP; }); });
  const ordered = [...links.values()].sort((x, y) => nodes.get(x.a)!.y - nodes.get(y.a)!.y || nodes.get(x.b)!.y - nodes.get(y.b)!.y);
  const ribbons = ordered.map((l) => {
    const a = nodes.get(l.a)!, b = nodes.get(l.b)!;
    const t = Math.max(1, l.n * k);
    const y0 = a.y + a.out, y1 = b.y + b.in;
    a.out += l.n * k; b.in += l.n * k;
    const x0 = colX(a.col) + NW, x1 = colX(b.col), mx = (x0 + x1) / 2;
    return { d: `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1} L${x1},${y1 + t} C${mx},${y1 + t} ${mx},${y0 + t} ${x0},${y0 + t} Z`, kind: b.kind, title: `${a.label} → ${b.label}: ${l.n.toLocaleString()} visits (${((l.n / a.n) * 100).toFixed(0)}% of those on ${a.label})` };
  });
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H + TOP + 6}`} className="block w-full min-w-[820px]" role="img" aria-label="Page flow">
        {cols.map((c, i) => <text key={i} x={colX(i)} y={12} fontSize={11} fill="var(--text-secondary)" style={{ textTransform: "uppercase", letterSpacing: ".04em" }}>{HEAD[c[0].col] ?? ""}</text>)}
        {ribbons.map((r, i) => <path key={i} d={r.d} fill={COLOR[r.kind]} opacity={r.kind === "page" ? 0.22 : r.kind === "left" ? 0.16 : 0.4}><title>{r.title}</title></path>)}
        {[...nodes.values()].map((nd) => {
          const x = colX(nd.col);
          return (
            <g key={`${nd.col}|${nd.key}`}>
              <rect x={x} y={nd.y} width={NW} height={nd.h} rx={2} fill={COLOR[nd.kind]}><title>{`${nd.label}: ${nd.n.toLocaleString()} visits`}</title></rect>
              {nd.h >= 11 && (
                <text x={x + NW + 6} y={nd.y + Math.min(nd.h / 2 + 4, 14)} fontSize={11.5} fill="var(--text-primary)">
                  {nd.label.length > 20 ? `${nd.label.slice(0, 19)}…` : nd.label} <tspan fill="var(--text-secondary)">{nd.n.toLocaleString()} · {((nd.n / total) * 100).toFixed(0)}%</tspan>
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="muted mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {(["page", "purchased", "checkout", "more", "left"] as Kind[]).map((kd) => <span key={kd} className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COLOR[kd] }} />{kd === "page" ? "A page on the site" : kd === "more" ? "Kept browsing (5+ pages)" : TERM[kd === "left" ? "Left" : kd === "checkout" ? "Checkout" : "Purchased"].label}</span>)}
        <span>Hover a band for the numbers. Percentages are of all visits.</span>
      </div>
    </div>
  );
}
