"use client";
import { useState } from "react";

/** Shows a table's first rows, in whatever order it is sorted, and the rest on request. A Total row stays and counts every row. */
export function ChannelRowsMore({ few, count, note, children }: { few: number; count: number; note: React.ReactNode; children: React.ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <div className={`chan-rows ${all ? "is-all" : ""}`}>
      {children}
      <div className="table-note flex items-start justify-between gap-3">
        <details><summary>How these numbers work</summary><div>{note}</div></details>
        {count > few && <button type="button" className="link whitespace-nowrap font-medium" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${count}`}</button>}
      </div>
    </div>
  );
}
