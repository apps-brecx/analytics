import Link from "next/link";
import { Delta, type Good } from "@/components/Card";
import { DataTable } from "@/components/ui/DataTable";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmt } from "@/lib/format";
import type { TermKey } from "@/lib/glossary";
import type { Part, ProfitReport } from "@/lib/profit";

type Line = { term: TermKey; label: string; v: (p: ProfitReport) => number; sign?: "+" | "−"; href?: string; good?: Good; parts?: (p: ProfitReport) => Part[] };

/** Top to bottom, the way the money moves. A line with no sign is what is left at that point. */
const LINES: Line[] = [
  { term: "grossSales", label: "Gross sales", v: (p) => p.grossSales, href: "/orders" },
  { term: "discounts", label: "Discounts", v: (p) => p.discounts, sign: "−", href: "/discounts" },
  { term: "returns", label: "Returns", v: (p) => p.returns, sign: "−" },
  { term: "netSales", label: "Net sales", v: (p) => p.netSales },
  { term: "shippingCharged", label: "Shipping charged", v: (p) => p.shippingCharged, sign: "+", good: "neutral" },
  { term: "cogs", label: "Product cost", v: (p) => p.cogs, sign: "−", href: "/products" },
  { term: "grossProfit", label: "Gross profit", v: (p) => p.grossProfit },
  { term: "shippingCost", label: "Shipping cost", v: (p) => p.shippingCost, sign: "−" },
  { term: "paymentFees", label: "Payment fees", v: (p) => p.paymentFees, sign: "−" },
  { term: "channelFees", label: "Marketplace fees", v: (p) => p.channelFees, sign: "−" },
  { term: "cmBeforeAds", label: "Contribution before ads", v: (p) => p.cmBeforeAds },
  { term: "adSpend", label: "Ad spend", v: (p) => p.adSpend, sign: "−", href: "/marketing", good: "neutral", parts: (p) => p.ads },
  { term: "contribution", label: "Profit", v: (p) => p.contribution },
  { term: "expenses", label: "Custom expenses", v: (p) => p.expenses, sign: "−", href: "/costs", parts: (p) => p.expenseParts },
  { term: "netProfit", label: "Net profit", v: (p) => p.netProfit },
];

/** From sales to net profit, a line each, with every line's share of net sales and its change. */
export function Statement({ cur, prev, prevLabel, keep }: { cur: ProfitReport; prev: ProfitReport | null; prevLabel: string | null; keep: string }) {
  const share = (v: number) => (cur.netSales > 0 ? fmt(v / cur.netSales, "pct") : "–");
  return (
    <DataTable id="profit-lines" data-nosort="">
      <thead><tr><th>Line</th><th className="num">Amount</th><th className="num">Share of net sales</th>{prev && <><th className="num">{prevLabel}</th><th className="num">Change</th></>}</tr></thead>
      <tbody>
        {LINES.map((l) => {
          const v = l.v(cur), was = prev ? l.v(prev) : null, left = !l.sign;
          const parts = l.parts?.(cur) ?? [], old = new Map((prev && l.parts ? l.parts(prev) : []).map((x) => [x.key, x.value]));
          const good: Good = l.good ?? (l.sign === "−" ? "down" : "up");
          return [
            <tr key={l.term} className={left ? "st-left" : undefined}>
              <td><span className="st-sign" aria-label={l.sign === "−" ? "minus" : l.sign === "+" ? "plus" : undefined}>{l.sign ?? ""}</span>{l.href ? <Link className="rec-link" href={`${l.href}${keep}`}>{l.label}</Link> : l.label}<InfoTip term={l.term} /></td>
              <td className="num">{fmt(v, "money")}</td>
              <td className="num">{share(v)}</td>
              {prev && <><td className="num muted">{fmt(was!, "money")}</td><td className="num"><Delta value={v} prev={was} good={good} /></td></>}
            </tr>,
            ...(parts.length > 1 || (parts.length === 1 && parts[0].label !== l.label) ? parts.map((x) => (
              <tr key={`${l.term}:${x.key}`} className="st-part">
                <td>{x.label}</td><td className="num">{fmt(x.value, "money")}</td><td className="num">{share(x.value)}</td>
                {prev && <><td className="num muted">{old.has(x.key) ? fmt(old.get(x.key)!, "money") : "–"}</td><td className="num">{old.get(x.key) ? <Delta value={x.value} prev={old.get(x.key)} good={good} /> : "–"}</td></>}
              </tr>
            )) : []),
          ];
        })}
      </tbody>
    </DataTable>
  );
}
