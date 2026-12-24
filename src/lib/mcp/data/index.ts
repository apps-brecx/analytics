// Every data tool an AI app can use, on top of the Ask panel's own.
import type { DataTool } from "./kit";
import { METRIC_TOOLS } from "./metrics";
import { PAGE_TOOLS } from "./pages";
import { TABLE_TOOLS } from "./tables";

export const DATA_TOOLS: DataTool[] = [...METRIC_TOOLS, ...PAGE_TOOLS, ...TABLE_TOOLS];
export const DATA_TOOL = new Map(DATA_TOOLS.map((t) => [t.name, t]));

/** Tools whose name or description fits the words, best first. */
export function findTools(words: string, max = 12): DataTool[] {
  const q = words.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  const score = (t: DataTool) => {
    const name = `${t.name} ${t.title}`.toLowerCase(), about = t.about.toLowerCase();
    return q.reduce((a, w) => a + (name.includes(w) ? 3 : 0) + (about.includes(w) ? 1 : 0), 0) - name.length / 1000;
  };
  return DATA_TOOLS.map((t) => ({ t, s: score(t) })).filter((x) => x.s > 0.5).sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.t);
}
