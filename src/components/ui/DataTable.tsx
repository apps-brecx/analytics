/**
 * The one table every page uses: `<DataTable><thead>…</thead><tbody>…</tbody></DataTable>` (look: "tables" in globals.css).
 * It scrolls inside its own frame, so the headings, the first column and a Total row stay in view. Sorting, column filters,
 * light dashes for empty cells and red losses are added to it by TableSort. `id` lets a TableTools control it.
 * Margin classes go on the frame, everything else on the table.
 */
export function DataTable({ className = "", id, children, ...rest }: React.TableHTMLAttributes<HTMLTableElement> & { "data-nosort"?: string }) {
  const all = className.split(/\s+/).filter(Boolean), margin = all.filter((c) => /^-?m[tbxy]?-/.test(c));
  return (
    <div id={id} className={["tw", ...margin].join(" ")}>
      <table className={["data", ...all.filter((c) => !margin.includes(c))].join(" ")} {...rest}>{children}</table>
    </div>
  );
}

/** A thin bar under a table's main number: this row against the biggest one. */
export function CellBar({ value, max }: { value: number; max: number }) {
  return <span className="cell-bar" aria-hidden><i style={{ width: `${max > 0 ? Math.max(value > 0 ? 2 : 0, Math.min(100, (value / max) * 100)) : 0}%` }} /></span>;
}

/** The explanation under a table, folded away until someone wants it. */
export function TableNote({ children, title = "How these numbers work" }: { children: React.ReactNode; title?: string }) {
  return <details className="table-note"><summary>{title}</summary><div>{children}</div></details>;
}
