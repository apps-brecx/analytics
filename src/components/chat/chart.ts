// The assistant can add a small chart to an answer as a ```chart block of JSON.
// This checks that JSON; anything that doesn't fit the expected shape is not
// drawn at all rather than guessed at.
export type Fmt = "money" | "int" | "pct";
export type ChartSpec =
  | { type: "line"; title: string; format: Fmt; series: string[]; points: { x: string; y: number[] }[] }
  | { type: "bar"; title: string; format: Fmt; series: string[]; points: { x: string; y: number[] }[] };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Check the assistant's JSON. Returns null when it isn't a chart we can draw honestly. */
export function parseChart(body: string): ChartSpec | null {
  let j: Record<string, unknown>;
  try { j = JSON.parse(body); } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const type = j.type === "bar" ? "bar" : j.type === "line" ? "line" : null;
  if (!type || !Array.isArray(j.points) || !j.points.length) return null;
  const format: Fmt = j.format === "int" || j.format === "pct" ? j.format : "money";
  const max = type === "line" ? 4 : 1;
  const series = (Array.isArray(j.series) ? j.series : []).slice(0, max).map((s) => String(s).slice(0, 40));
  if (!series.length) series.push(String(j.title ?? "Value").slice(0, 40));
  const points: { x: string; y: number[] }[] = [];
  for (const p of j.points.slice(0, type === "line" ? 120 : 15)) {
    if (!p || typeof p !== "object") continue;
    const x = String((p as { x?: unknown }).x ?? "").slice(0, 40);
    const raw = (p as { y?: unknown }).y;
    const ys = (Array.isArray(raw) ? raw : [raw]).slice(0, series.length).map(num);
    if (!x || ys.some((v) => v === null)) continue;
    points.push({ x, y: ys as number[] });
  }
  if (!points.length) return null;
  return { type, title: String(j.title ?? "").slice(0, 80), format, series, points };
}

