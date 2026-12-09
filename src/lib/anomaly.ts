// Anomaly scores. Pure functions, no database.

/** Robust z-score of today's value against a history of daily values (median / MAD). */
export function robustZ(actual: number, history: number[]): { z: number; expected: number } {
  const h = history.filter((x) => Number.isFinite(x));
  if (h.length < 7) return { z: 0, expected: actual };
  const s = [...h].sort((a, b) => a - b);
  const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  const dev = h.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
  const mad = dev.length % 2 ? dev[(dev.length - 1) / 2] : (dev[dev.length / 2 - 1] + dev[dev.length / 2]) / 2;
  // floor the spread at 5% of the median so a flat history doesn't make tiny moves "anomalies"
  const sigma = Math.max(1.4826 * mad, Math.abs(med) * 0.05, 1e-9);
  return { z: (actual - med) / sigma, expected: med };
}

/** z-score of a rate (k successes of n) against a baseline rate p0. */
export function rateZ(k: number, n: number, p0: number): number {
  if (n <= 0 || p0 <= 0 || p0 >= 1) return 0;
  return (k - n * p0) / Math.sqrt(n * p0 * (1 - p0));
}

export type Contribution = { key: string; actual: number; expected: number; delta: number; share: number };

/**
 * Split a total's change across segments: which segments explain the move.
 * `cur` and `base` map segment -> value (base already scaled to one day).
 */
export function contributions(cur: Record<string, number>, base: Record<string, number>): Contribution[] {
  const keys = new Set([...Object.keys(cur), ...Object.keys(base)]);
  const rows = [...keys].map((key) => ({ key, actual: cur[key] ?? 0, expected: base[key] ?? 0, delta: (cur[key] ?? 0) - (base[key] ?? 0), share: 0 }));
  const total = rows.reduce((s, r) => s + r.delta, 0);
  for (const r of rows) r.share = total ? r.delta / total : 0;
  return rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}
