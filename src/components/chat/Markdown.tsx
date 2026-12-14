// A small, safe renderer for the assistant's answers: paragraphs, headings,
// lists, tables, code and bold. Links only go to pages of this dashboard, and
// images are never loaded, so an answer can't send data anywhere.
import dynamic from "next/dynamic";
import Link from "next/link";
import type { ReactNode } from "react";
import { parseChart } from "./chart";

const ChatChart = dynamic(() => import("./ChatChart"), { ssr: false, loading: () => <ChartNote>Drawing chart…</ChartNote> });
const ChartNote = ({ children }: { children: ReactNode }) => <div className="muted rounded-lg border border-dashed border-[var(--border)] px-3 py-6 text-center text-xs">{children}</div>;

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;

function inline(raw: string, key: string): ReactNode[] {
  const text = raw.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, "$1"); // images are never loaded: keep only their caption
  return text.split(INLINE).map((part, i) => {
    const k = `${key}-${i}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={k}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={k} className="rounded bg-[var(--grid)] px-1 py-0.5 text-[0.85em]">{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const href = link[2];
      return href.startsWith("/") && !href.startsWith("//") ? <Link key={k} href={href} className="text-[var(--accent)] underline">{link[1]}</Link> : <span key={k}>{link[1]}</span>;
    }
    return part;
  });
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isRule = (line: string) => line.includes("-") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const LIST = /^\s*(?:[-*•]|\d+[.)])\s+/;
const numeric = (c: string) => /^[-+(]?[$€£]?[\d,.]+[%x)]?$/.test(c) || c === "–" || c === "-";

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const tableAt = (n: number) => lines[n].includes("|") && n + 1 < lines.length && isRule(lines[n + 1]);
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i], key = `b${i}`;
    if (!line.trim()) { i++; continue; }
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim().toLowerCase();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith("```"); i++) body.push(lines[i]);
      const closed = i < lines.length;
      i++;
      if (lang === "chart") {
        // While the answer is still streaming in, the chart's JSON is incomplete.
        const spec = closed ? parseChart(body.join("\n")) : null;
        out.push(spec ? <ChatChart key={key} spec={spec} /> : <ChartNote key={key}>{closed ? "This chart couldn't be drawn." : "Drawing chart…"}</ChartNote>);
        continue;
      }
      out.push(<pre key={key} className="overflow-x-auto rounded-md bg-[var(--grid)] p-2 text-xs"><code>{body.join("\n")}</code></pre>);
      continue;
    }
    if (tableAt(i)) {
      const head = cells(line), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
      out.push(
        <div key={key} className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead><tr>{head.map((h, c) => <th key={c} className={`border-b border-[var(--border)] px-2 py-1 font-medium text-[var(--text-secondary)] ${rows.length && rows.every((r) => numeric(r[c] ?? "")) ? "text-right" : "text-left"}`}>{inline(h, `${key}h${c}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, n) => <tr key={n}>{head.map((_, c) => <td key={c} className={`border-b border-[var(--grid)] px-2 py-1 tabular-nums ${numeric(r[c] ?? "") ? "text-right" : ""}`}>{inline(r[c] ?? "", `${key}r${n}c${c}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { out.push(<p key={key} className="mt-1 font-semibold">{inline(h[2], key)}</p>); i++; continue; }
    if (LIST.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line), items: { text: string; depth: number }[] = [];
      for (; i < lines.length && (LIST.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length > 0)); i++) {
        if (LIST.test(lines[i])) items.push({ text: lines[i].replace(LIST, ""), depth: /^\s{2,}/.test(lines[i]) ? 1 : 0 });
        else items[items.length - 1].text += ` ${lines[i].trim()}`;
      }
      const Tag = ordered ? "ol" : "ul";
      out.push(<Tag key={key} className={`space-y-1 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>{items.map((it, n) => <li key={n} className={it.depth ? "ml-4" : ""}>{inline(it.text, `${key}l${n}`)}</li>)}</Tag>);
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && !/^#{1,4}\s/.test(lines[i]) && !lines[i].trim().startsWith("```") && !tableAt(i); i++) para.push(lines[i].trim());
    out.push(<p key={key}>{inline(para.join(" "), key)}</p>);
  }
  return <div className="space-y-2 leading-relaxed">{out}</div>;
}
