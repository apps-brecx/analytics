/** A table cell's text for a spreadsheet: its lines joined, and a plain number where the cell is one ("−$1,319" -> -1319). */
export function csvCell(text: string): string {
  const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const first = lines[0] ?? "";
  const m = /^([-−])?\$?([\d,]+(?:\.\d+)?)$/.exec(first);
  if (m) return `${m[1] ? "-" : ""}${m[2].replace(/,/g, "")}`;
  if (/^[–—]$/.test(first)) return "";
  // The small print under a number is about the number, not part of it; under words it is worth keeping.
  return /^[-−+$<]?[\d.]/.test(first) ? first : lines.join(" · ");
}

/** One row. Text that a spreadsheet would run as a formula gets a ' in front. */
export function csvLine(cells: string[]): string {
  return cells.map((c) => {
    const s = /^[=+@\t\r]|^-(?![\d.])/.test(c) ? `'${c}` : c;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",");
}
