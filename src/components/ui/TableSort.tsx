"use client";
import { useEffect } from "react";
import { sortKey, columnKind, compareKeys, type Kind, type Key } from "@/lib/table-sort";

/**
 * Makes the column headings of every table in the dashboard sortable, on every page, including tables added later:
 * click a heading to sort by it (numbers, dates and times biggest/newest first, words A to Z), click again to flip it,
 * a third click puts the table back in its own order. Works by keyboard too (Tab to a heading, Enter or Space).
 *
 * Mounted once in the root layout and works on the page as drawn, so no table needs code of its own. Rules:
 * - The heading row is the last row of <thead>. Tables with no <thead> (label/value lists) are left alone.
 * - A row with a cell spanning several columns (an opened order's items, a "Show all" row) moves with the row above it;
 *   such rows at the end of the table stay at the end. Rows marked `ads-group` or `data-sort-group` start a group,
 *   and rows are sorted within each group.
 * - A "Total" row (first cell starts with Total / All / Overall) and <tfoot> stay at the bottom.
 * - A cell's `data-sort` attribute, when set, is used instead of its text (for values the text can't show exactly).
 * - `data-nosort` on a table or a heading turns sorting off for it; a table whose own code sorts it sets that too.
 * - Clicks on links, buttons and info icons inside a heading do what they did before and don't sort.
 * When the page redraws the table (new dates, the minute refresh, typing in a table's search box) the chosen sort is
 * put back.
 */
export function TableSort() {
  useEffect(() => {
    const seen = new WeakSet<HTMLTableElement>();
    const scan = () => {
      document.querySelectorAll<HTMLTableElement>("table").forEach((t) => {
        if (seen.has(t)) { wireHeads(t); return; }
        if (t.hasAttribute("data-nosort") || t.classList.contains("ui-cal-grid") || !t.tHead) return;
        seen.add(t);
        enhance(t);
      });
    };
    let raf = 0;
    const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; scan(); }); };
    scan();
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  return null;
}

type State = { col: number; dir: "asc" | "desc" } | null;
const states = new WeakMap<HTMLTableElement, State>();
/** First order each row was seen in, so a third click can put the table back. */
const firstSeen = new WeakMap<HTMLTableRowElement, number>();
let seenCounter = 0;
/** Tables whose rows are being moved right now (their own observer ignores those moves). */
const moving = new WeakSet<HTMLTableElement>();

function headRow(t: HTMLTableElement): HTMLTableRowElement | null {
  const rows = t.tHead?.rows;
  return rows && rows.length ? rows[rows.length - 1] : null;
}

/** Column index of each heading cell in the heading row, counting spans. */
function headCells(t: HTMLTableElement): { th: HTMLTableCellElement; col: number }[] {
  const tr = headRow(t);
  if (!tr) return [];
  const out: { th: HTMLTableCellElement; col: number }[] = [];
  let col = 0;
  for (const th of Array.from(tr.cells)) {
    if (th.colSpan === 1) out.push({ th, col });
    col += th.colSpan;
  }
  return out;
}

function enhance(t: HTMLTableElement) {
  wireHeads(t);
  // Put the chosen sort back whenever the page redraws the rows.
  const mo = new MutationObserver(() => {
    if (moving.has(t)) return;
    noteRows(t);
    const s = states.get(t);
    if (s) apply(t, s);
    else paint(t);
  });
  for (const tb of Array.from(t.tBodies)) mo.observe(tb, { childList: true });
  // A tbody can be swapped out as a whole; watch the table for that too.
  mo.observe(t, { childList: true });
  noteRows(t);
}

/** Make each heading clickable (again, if the page redrew the heading row). */
function wireHeads(t: HTMLTableElement) {
  if (t.hasAttribute("data-nosort")) return;
  for (const { th, col } of headCells(t)) {
    if (th.hasAttribute("data-nosort") || th.dataset.sortWired === "1") continue;
    if (!th.textContent?.trim()) continue; // a tick-box or empty heading
    th.dataset.sortWired = "1";
    th.dataset.sortable = "";
    th.tabIndex = 0;
    if (!th.title) th.title = "Click to sort";
    const go = () => {
      const cur = states.get(t);
      const kind = kindOf(t, col);
      const first: "asc" | "desc" = kind === "text" ? "asc" : "desc";
      let next: State;
      if (!cur || cur.col !== col) next = { col, dir: first };
      else if (cur.dir === first) next = { col, dir: first === "asc" ? "desc" : "asc" };
      else next = null;
      states.set(t, next);
      apply(t, next);
    };
    th.addEventListener("click", (e) => {
      const el = e.target as Element;
      if (el.closest("a,button,input,select,label,[role=button],[role=dialog],[role=listbox],.info-tip,.ui-trigger")) return;
      if (window.getSelection()?.toString()) return; // they were selecting the heading's text
      go();
    });
    th.addEventListener("keydown", (e) => {
      if (e.target !== th || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      go();
    });
  }
  paint(t);
}

function noteRows(t: HTMLTableElement) {
  for (const tb of Array.from(t.tBodies)) for (const r of Array.from(tb.rows)) if (!firstSeen.has(r)) firstSeen.set(r, seenCounter++);
}

/** Arrows and aria-sort on the headings. */
function paint(t: HTMLTableElement) {
  const s = states.get(t);
  for (const { th, col } of headCells(t)) {
    if (!th.hasAttribute("data-sortable")) continue;
    if (s && s.col === col) {
      if (th.dataset.sortDir !== s.dir) th.dataset.sortDir = s.dir;
      th.setAttribute("aria-sort", s.dir === "asc" ? "ascending" : "descending");
    } else if (th.dataset.sortDir) {
      delete th.dataset.sortDir;
      th.removeAttribute("aria-sort");
    }
  }
}

const isSpanRow = (r: HTMLTableRowElement) => Array.from(r.cells).some((c) => c.colSpan > 1) || r.cells.length === 0;
const isGroupRow = (r: HTMLTableRowElement) => r.classList.contains("ads-group") || r.hasAttribute("data-sort-group");
const TOTAL = /^\s*(totals?|all\b|overall|grand total|sum\b)/i;
const isTotalRow = (r: HTMLTableRowElement) => r.hasAttribute("data-sort-pin") || TOTAL.test(r.cells[0]?.textContent ?? "");

/** The cell in column `col` of a data row (rows here have no spanning cells, so the index is the column). */
const cellAt = (r: HTMLTableRowElement, col: number) => r.cells[col] as HTMLTableCellElement | undefined;
const cellText = (c: HTMLTableCellElement | undefined) => (c ? c.dataset.sort ?? c.innerText ?? c.textContent ?? "" : "");

function kindOf(t: HTMLTableElement, col: number): Kind {
  const vals: Key[] = [];
  for (const tb of Array.from(t.tBodies)) for (const r of Array.from(tb.rows)) if (!isSpanRow(r) && !isTotalRow(r)) vals.push(sortKey(cellText(cellAt(r, col))));
  return columnKind(vals);
}

type Block = { lead: HTMLTableRowElement; rows: HTMLTableRowElement[] };

/** Sort (or un-sort) the rows of each tbody, keeping groups, attached rows and totals in place. */
function apply(t: HTMLTableElement, s: State) {
  moving.add(t);
  try {
    const kind = s ? kindOf(t, s.col) : "text";
    for (const tb of Array.from(t.tBodies)) {
      const rows = Array.from(tb.rows);
      const dataRows = rows.filter((r) => !isSpanRow(r));
      if (dataRows.length < 2) continue;
      // Split into groups (at group headings), each a list of blocks (a row plus the rows hanging off it).
      type Group = { head: HTMLTableRowElement | null; blocks: Block[]; pinned: HTMLTableRowElement[]; tail: HTMLTableRowElement[] };
      const groups: Group[] = [{ head: null, blocks: [], pinned: [], tail: [] }];
      for (const r of rows) {
        const g = groups[groups.length - 1];
        if (isGroupRow(r)) { groups.push({ head: r, blocks: [], pinned: [], tail: [] }); continue; }
        if (isSpanRow(r)) {
          const last = g.blocks[g.blocks.length - 1];
          if (last && !g.pinned.length) last.rows.push(r); else g.tail.push(r);
          continue;
        }
        if (isTotalRow(r)) { g.pinned.push(r); continue; }
        g.blocks.push({ lead: r, rows: [r] });
      }
      // Rows hanging off the very last row of a group that are a "Show all" / note row stay at the end.
      for (const g of groups) {
        const last = g.blocks[g.blocks.length - 1];
        if (!last) continue;
        while (last.rows.length > 1 && !last.rows[last.rows.length - 1].classList.contains("ord-detail") && !last.rows[last.rows.length - 1].hasAttribute("data-sort-with")) {
          g.tail.unshift(last.rows.pop()!);
        }
      }
      const keyOf = new Map<HTMLTableRowElement, Key>();
      if (s) for (const g of groups) for (const b of g.blocks) keyOf.set(b.lead, sortKey(cellText(cellAt(b.lead, s.col))));
      const want: HTMLTableRowElement[] = [];
      for (const g of groups) {
        const blocks = [...g.blocks].sort((a, b) => {
          if (s) {
            const c = compareKeys(keyOf.get(a.lead)!, keyOf.get(b.lead)!, kind, s.dir);
            if (c) return c;
          }
          return (firstSeen.get(a.lead) ?? 0) - (firstSeen.get(b.lead) ?? 0);
        });
        if (g.head) want.push(g.head);
        for (const b of blocks) want.push(...b.rows);
        want.push(...g.pinned, ...g.tail);
      }
      // Move only what is out of place.
      want.forEach((r, i) => { if (tb.rows[i] !== r) tb.insertBefore(r, tb.rows[i] ?? null); });
    }
    paint(t);
  } finally {
    // The observer's records for our own moves arrive after this; let them pass first.
    queueMicrotask(() => moving.delete(t));
  }
}
