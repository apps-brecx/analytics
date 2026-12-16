"use client";
// Columns for server pages: a server page can't hand a format function to a client chart, so it names the format.
// "share" prints each column as its share of `total` (e.g. 34%).
import { Columns, type BarItem } from "@/components/charts/Bars";
import { fmt } from "@/lib/format";

export function ServerColumns({ format, total, ...rest }: { items: BarItem[]; ariaLabel: string; format: "int" | "money" | "share"; total?: number; labels?: "all" | "max" | "none"; ticks?: "all" | number; height?: number }) {
  const f = format === "share" ? (v: number) => (total ? `${Math.round((v / total) * 100)}%` : "–") : (v: number) => fmt(v, format);
  return <Columns {...rest} fmt={f} />;
}
