"use client";
// Downloading a table as it shows: the columns turned on, the rows that match its filters, in the order they are sorted.
import { csvCell, csvLine } from "./csv-cell";
import { readText } from "@/components/ui/TableSort";

function save(lines: string[], name: string) {
  const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name} ${new Date().toLocaleDateString("en-CA")}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const cellText = (c: HTMLElement) => c.dataset.csv ?? csvCell(readText(c));

function linesOf(t: HTMLTableElement, keep: (r: HTMLTableRowElement) => boolean): string[] {
  const head = t.tHead?.rows[t.tHead.rows.length - 1];
  if (!head) return [];
  const cols = Array.from(head.cells).map((c, i) => ({ i, text: csvCell(readText(c)), on: getComputedStyle(c).display !== "none" })).filter((c) => c.on && c.text);
  const rows = Array.from(t.tBodies).flatMap((b) => Array.from(b.rows)).filter((r) => r.cells.length === head.cells.length && !r.hasAttribute("data-col-hide") && keep(r));
  return [csvLine(cols.map((c) => c.text)), ...rows.map((r) => csvLine(cols.map((c) => cellText(r.cells[c.i]))))];
}

export function downloadTable(id: string, name: string) {
  const t = document.querySelector<HTMLTableElement>(`#${CSS.escape(id)} > table`);
  if (t) save(linesOf(t, () => true), name);
}

/** The ticked rows (components/lists/SelectBox), if they are in a table on this page. */
export function tickedLines(): string[] {
  for (const t of Array.from(document.querySelectorAll<HTMLTableElement>("table"))) {
    const lines = linesOf(t, (r) => !!r.querySelector("input[data-sel-id]:checked"));
    if (lines.length > 1) return lines;
  }
  return [];
}
export function downloadTicked(name: string) {
  const l = tickedLines();
  if (l.length) save(l, name);
}
