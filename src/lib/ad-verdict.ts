// The one-line read on each ad on the Ads page (and its Winners / Losing cards).
import { fmt } from "./format";

export type VerdictInput = { spend: number; revenue: number; orders: number; ctrEarly: number | null; ctrLate: number | null };
export type Verdict = { text: string; tone: "good" | "bad" | "muted" };
const rate = (a: number, b: number) => (b ? a / b : 0);

export function verdict(r: VerdictInput, avgRoas: number): Verdict {
  const roas = rate(r.revenue, r.spend);
  if (r.spend < 50) return { text: "Too early", tone: "muted" };
  if (r.ctrEarly && r.ctrLate && r.ctrLate < r.ctrEarly * 0.7) return { text: `Tiring: CTR down ${fmt(1 - r.ctrLate / r.ctrEarly, "pct")}`, tone: "bad" };
  // Never a winner without real credited sales: at least one whole order, and an average to beat.
  if (r.orders <= 0 || r.revenue <= 0) return { text: "No sales credited", tone: "bad" };
  if (avgRoas > 0 && r.orders >= 1 && roas >= avgRoas * 1.3) return { text: "Winner: scale", tone: "good" };
  if (roas < avgRoas * 0.5) return { text: "Losing: cut or fix", tone: "bad" };
  return { text: "Average", tone: "muted" };
}
