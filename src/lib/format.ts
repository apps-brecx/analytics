import type { Fmt } from "./metrics";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function fmt(v: number | null | undefined, f: Fmt): string {
  if (v == null || !Number.isFinite(v)) return "–";
  switch (f) {
    case "money": return Math.abs(v) < 100 ? usd2.format(v) : usd.format(v);
    case "int": return int.format(v);
    case "pct": return `${(v * 100).toFixed(Math.abs(v) < 0.1 ? 2 : 1)}%`;
    case "ratio": return `${v.toFixed(2)}x`;
    case "num": return v.toFixed(2);
    case "duration": { const s = Math.round(v); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; }
  }
}

export function delta(cur: number, prev: number | null | undefined): number | null {
  if (prev == null || !Number.isFinite(prev) || prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

export const money = (v: number) => fmt(v, "money");
