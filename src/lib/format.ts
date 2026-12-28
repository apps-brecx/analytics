import type { Fmt } from "./metrics";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** A figure for the screen. Below zero it gets a real minus sign, the same one the changes use. */
export function fmt(v: number | null | undefined, f: Fmt): string {
  if (v == null || !Number.isFinite(v)) return "–";
  return write(v, f).replace(/^-/, "−");
}

function write(v: number, f: Fmt): string {
  switch (f) {
    case "money": return Math.abs(v) < 100 ? usd2.format(v) : usd.format(v);
    case "int": return int.format(v);
    case "pct": return `${(v * 100).toFixed(Math.abs(v) < 0.01 && v !== 0 ? 2 : 1)}%`;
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

/** A credited order count, which can be a fraction (an order shared by two channels is 0.5 each): "12", "36.5", "<0.1", "0". */
export function fmtCredit(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v === 0) return "0";
  if (Math.abs(v) < 0.05) return "<0.1";
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? r.toLocaleString("en-US") : r.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
