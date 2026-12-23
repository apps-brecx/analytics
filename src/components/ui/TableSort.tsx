"use client";
import { useEffect, useMemo, useReducer, useState } from "react";
import { sortKey, columnKind, compareKeys, type Kind, type Key } from "@/lib/table-sort";
import { isOff, matches, readCell, type ColumnFilter, type FilterCell } from "@/lib/table-filter";
import { ColumnFilterPop, FUNNEL } from "./ColumnFilter";

/**
 * Makes every column of every table in the dashboard sortable and filterable, on every page, including tables added later:
 * click a heading to sort by it (numbers, dates and times biggest/newest first, words A to Z), click again to flip it.
 * Works by keyboard too (Tab to a heading, Enter or Space).
 *
 * Mounted once in the root layout and works on the page as drawn, so no table needs code of its own. Rules:
 * - The heading row is the last row of <thead>. Tables with no <thead> (label/value lists) are left alone.
 * - A row with a cell spanning several columns (an opened order's items, a "Show all" row) moves with the row above it;
 *   such rows at the end of the table stay at the end. Rows marked `ads-group` or `data-sort-group` start a group,
 *   and rows are sorted within each group.
 * - A "Total" row (first cell starts with Total / All / Overall) and <tfoot> stay at the bottom.
 * - A cell's `data-sort` attribute, when set, is used instead of its text (for values the text can't show exactly).
 * - `data-aside` on something in a cell leaves it out of what sorting, filters and downloads read (a small link beside a name).
 * - `data-nosort` on a table or a heading turns sorting off for it; a table whose own code sorts it sets that too.
 * - Clicks on links, buttons and info icons inside a heading do what they did before and don't sort.
 * - `data-sort-start="desc"` on a heading says the rows already come sorted by it: its arrow shows from the start.
 * It also marks cells for the table look in globals.css: `data-empty` (a dash), `data-neg` (a loss in a profit or margin
 * column), `data-sorted` (the column sorted by) and `data-total` on the Total row.
 * When the page redraws the table (new dates, the minute refresh, typing in a table's search box) the chosen sort is
 * put back.
 *
 * Filters: a funnel at the right edge of every heading opens ColumnFilterPop (which also sorts, in words). Rows that
 * don't match get `data-col-hide` (hidden in globals.css; MoreRows counts only the rest). Rows attached to a hidden row and
 * headings of empty groups are hidden with them; "Total" rows stay, and the line under the table says they count every row.
 * `data-show-all` on a button that reveals the rest of a shortened list: pressed before filtering, so every row is searched.
 * Filters are remembered per page until the tab is reloaded, so changing dates or coming back keeps them.
 */
export function TableSort() {
  const [open, setOpen] = useState<Open | null>(null);
  const [version, redraw] = useReducer((n: number) => n + 1, 0);
  const anchor = useMemo(() => ({ current: open?.btn ?? null }), [open]);

  useEffect(() => {
    openFilter = (o) => {
      o.t.querySelectorAll<HTMLButtonElement>("tbody [data-show-all]").forEach((b) => b.click());
      setOpen((cur) => (cur?.btn === o.btn ? null : o));
    };
    onFiltered = (t) => { setOpen((cur) => (cur && !cur.btn.isConnected ? null : cur)); if (t) redraw(); };
    const seen = new WeakSet<HTMLTableElement>();
    const scan = () => {
      document.querySelectorAll<HTMLTableElement>("table").forEach((t) => {
        if (t.closest(".ask-answer")) return; // a small table inside a chat answer: nothing to sort, and no room for the icons
        if (seen.has(t)) { wireHeads(t); return; }
        if (t.hasAttribute("data-nosort") && t.classList.contains("data")) { seen.add(t); keepDressed(t); return; }
        if (t.hasAttribute("data-nosort") || t.classList.contains("ui-cal-grid") || !t.tHead) return;
        seen.add(t);
        enhance(t);
      });
    };
    let raf = 0;
    const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; scan(); onFiltered(null); }); };
    rescan = later;
    scan();
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);

  // Read again whenever the rows change (version).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => (open ? { cells: dataRows(open.t).map((r) => filterCell(r, open.col)), ...counts(open.t) } : null), [open, version]);
  if (!open || !now) return null;
  const sorted = sortNow(open.t);
  const about = open.btn.parentElement?.querySelector<HTMLElement>(".info-tip")?.dataset.about;
  return (
    <ColumnFilterPop about={about} key={`${open.name}:${open.col}`} anchor={anchor} name={open.name} cells={now.cells} value={filters.get(open.t)?.get(open.col) ?? null}
      shown={now.shown} total={now.total} onClose={() => setOpen(null)} onChange={(f) => { setFilter(open.t, open.col, f); redraw(); }}
      sort={sorted?.col === open.col ? sorted.dir : null} onSort={(dir) => { sortBy(open.t, { col: open.col, dir }); redraw(); }} />
  );
}

type Open = { t: HTMLTableElement; col: number; name: string; btn: HTMLButtonElement };
/** Set while TableSort is mounted: the plain functions below reach the component through these. */
let openFilter: (o: Open) => void = () => {};
let onFiltered: (t: HTMLTableElement | null) => void = () => {};
let rescan: () => void = () => {};

type State = { col: number; dir: "asc" | "desc" } | null;
const states = new WeakMap<HTMLTableElement, State>();
/** The sort showing: the one picked, or the order the page says its rows come in. */
function sortNow(t: HTMLTableElement): State {
  const s = states.get(t);
  if (s) return s;
  const h = headCells(t).find(({ th }) => th.dataset.sortStart);
  return h ? { col: h.col, dir: h.th.dataset.sortStart === "asc" ? "asc" : "desc" } : null;
}
/** First order each row was seen in: equal rows keep it. */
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
  const kept = remembered.get(memoryKey(t));
  if (kept?.size) { filters.set(t, new Map(kept)); watchFiltered(t); }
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
  if (kept?.size) applyFilters(t);
  keepDressed(t);
}

/** Figures change in place when the dates do, so look at the cells again after any change to them. */
function keepDressed(t: HTMLTableElement) {
  dress(t);
  let raf = 0;
  new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; dress(t); }); }).observe(t, { childList: true, characterData: true, subtree: true });
}

const DASH = /^[–—-]$/, LOSS = /^[-−]\s*[$\d]/, PROFIT = /profit|margin/i;
const mark = (el: HTMLElement, name: string, on: boolean) => { if (el.hasAttribute(name) !== on) el.toggleAttribute(name, on); };
/** Marks cells for the look in globals.css: dashes, losses, the sorted column, the Total row. */
function dress(t: HTMLTableElement) {
  if (!t.classList.contains("data")) return;
  const heads = headCells(t), s = sortNow(t), own = heads.find((h) => h.th.dataset.sortDir)?.col;
  const sorted = s?.col ?? own, profit = new Set(heads.filter((h) => PROFIT.test(h.th.textContent ?? "")).map((h) => h.col));
  for (const part of [...Array.from(t.tBodies), ...(t.tFoot ? [t.tFoot] : [])]) for (const r of Array.from(part.rows)) {
    if (isSpanRow(r)) continue;
    const total = part === t.tFoot || isTotalRow(r);
    mark(r, "data-total", total && r === part.rows[part.rows.length - 1]);
    Array.from(r.cells).forEach((c, i) => {
      const text = c.textContent?.trim() ?? "";
      mark(c, "data-empty", DASH.test(text));
      mark(c, "data-neg", profit.has(i) && LOSS.test(text));
      mark(c, "data-sorted", i === sorted);
    });
  }
}

/** Make each heading clickable (again, if the page redrew the heading row). */
function wireHeads(t: HTMLTableElement) {
  if (t.hasAttribute("data-nosort")) return;
  for (const { th, col } of headCells(t)) {
    addFunnel(t, th, col);
    if (th.hasAttribute("data-nosort") || th.dataset.sortWired === "1") continue;
    if (!th.textContent?.trim()) continue; // a tick-box or empty heading
    th.dataset.sortWired = "1";
    th.dataset.sortable = "";
    th.tabIndex = 0;
    const about = th.querySelector<HTMLElement>(".info-tip")?.dataset.about;
    if (about) th.setAttribute("aria-description", about);
    else if (!th.title && !th.querySelector(".info-tip")) th.title = "Click to sort"; // a heading with an explanation shows that instead
    const go = () => {
      const cur = sortNow(t);
      const kind = kindOf(t, col);
      const first: "asc" | "desc" = kind === "text" ? "asc" : "desc";
      sortBy(t, { col, dir: cur?.col === col ? (cur.dir === "asc" ? "desc" : "asc") : first });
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

function sortBy(t: HTMLTableElement, s: State) {
  states.set(t, s);
  apply(t, s);
}

function noteRows(t: HTMLTableElement) {
  for (const tb of Array.from(t.tBodies)) for (const r of Array.from(tb.rows)) if (!firstSeen.has(r)) firstSeen.set(r, seenCounter++);
}

/** Arrows and aria-sort on the headings, and which funnels are lit. */
function paint(t: HTMLTableElement) {
  const s = sortNow(t), f = filters.get(t);
  for (const { th, col } of headCells(t)) th.querySelector(":scope > .col-filter")?.toggleAttribute("data-on", !!f?.has(col));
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
  dress(t);
}

const isSpanRow = (r: HTMLTableRowElement) => Array.from(r.cells).some((c) => c.colSpan > 1) || r.cells.length === 0;
const isGroupRow = (r: HTMLTableRowElement) => r.classList.contains("ads-group") || r.hasAttribute("data-sort-group");
const TOTAL = /^\s*(totals?|all\b|overall|grand total|sum\b)/i;
const isTotalRow = (r: HTMLTableRowElement) => r.hasAttribute("data-sort-pin") || TOTAL.test(r.cells[0]?.textContent ?? "");

/** The cell in column `col` of a data row (rows here have no spanning cells, so the index is the column). */
const cellAt = (r: HTMLTableRowElement, col: number) => r.cells[col] as HTMLTableCellElement | undefined;
const cellText = (c: HTMLTableCellElement | undefined) => (c ? c.dataset.sort ?? readText(c) : "");

/** An element's text with a line break around each block, like innerText but also right for rows that are hidden just now. */
export function readText(el: Element): string {
  let out = "";
  const own = getComputedStyle(el), inRow = own.display.endsWith("flex") && !own.flexDirection.startsWith("column"); // side by side = one line
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) { out += n.nodeValue; continue; }
    if (!(n instanceof HTMLElement) || n.classList.contains("sr-only") || n.hasAttribute("data-aside")) continue;
    if (n.tagName === "BR") { out += "\n"; continue; }
    const d = getComputedStyle(n).display;
    if (d === "none") continue;
    out += inRow ? ` ${readText(n)} ` : d.startsWith("inline") || d === "contents" ? readText(n) : `\n${readText(n)}\n`;
  }
  return out;
}

function kindOf(t: HTMLTableElement, col: number): Kind {
  const vals: Key[] = [];
  for (const tb of Array.from(t.tBodies)) for (const r of Array.from(tb.rows)) if (!isSpanRow(r) && !isTotalRow(r)) vals.push(sortKey(cellText(cellAt(r, col))));
  return columnKind(vals);
}

type Block = { lead: HTMLTableRowElement; rows: HTMLTableRowElement[] };

type Group = { head: HTMLTableRowElement | null; blocks: Block[]; pinned: HTMLTableRowElement[]; tail: HTMLTableRowElement[] };

/** A tbody's rows as groups (at group headings), each a list of blocks (a row plus the rows hanging off it). */
function groupsOf(tb: HTMLTableSectionElement): Group[] {
  const groups: Group[] = [{ head: null, blocks: [], pinned: [], tail: [] }];
  for (const r of Array.from(tb.rows)) {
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
  return groups;
}

/** Sort (or un-sort) the rows of each tbody, keeping groups, attached rows and totals in place. */
function apply(t: HTMLTableElement, s: State) {
  moving.add(t);
  try {
    const kind = s ? kindOf(t, s.col) : "text";
    for (const tb of Array.from(t.tBodies)) {
      const rows = Array.from(tb.rows);
      const dataRows = rows.filter((r) => !isSpanRow(r));
      if (dataRows.length < 2) continue;
      const groups = groupsOf(tb);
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

// ---- Column filters

const filters = new WeakMap<HTMLTableElement, Map<number, ColumnFilter>>();
/** Filters by page and table, so they come back after the dates change or on returning to the page. */
const remembered = new Map<string, Map<number, ColumnFilter>>();
const watched = new WeakSet<HTMLTableElement>();

const headsText = (t: HTMLTableElement) => headCells(t).map((h) => h.th.textContent?.trim()).join("|");
const memories = new WeakMap<HTMLTableElement, string>();
function memoryKey(t: HTMLTableElement): string {
  let k = memories.get(t);
  if (!k) {
    const heads = headsText(t);
    const nth = Array.from(document.querySelectorAll("table")).filter((x) => x.tHead && headsText(x) === heads).indexOf(t);
    memories.set(t, (k = `${location.pathname}|${heads}|${nth}`));
  }
  return k;
}

const dataRows = (t: HTMLTableElement) => Array.from(t.tBodies).flatMap((tb) => groupsOf(tb).flatMap((g) => g.blocks.map((b) => b.lead)));
function counts(t: HTMLTableElement) {
  const rows = dataRows(t);
  return { total: rows.length, shown: rows.filter((r) => !r.hasAttribute("data-col-hide")).length };
}

function filterCell(r: HTMLTableRowElement, col: number): FilterCell {
  const c = cellAt(r, col);
  if (!c) return readCell("");
  const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
  const chips = Array.from(c.querySelectorAll<HTMLElement>(".tag")).map((x) => tidy(readText(x))).filter(Boolean);
  // A cell made only of chips offers each chip; a chip beside a name is just part of that row's small print.
  const onlyChips = chips.length > 0 && tidy(readText(c)).replace(/\s/g, "").length === chips.join("").replace(/\s/g, "").length;
  return readCell(readText(c), onlyChips ? chips : undefined, c.dataset.sort);
}

/** When each heading was first seen drawn by React. */
const drawnAt = new WeakMap<Element, number>();
/** Put the funnel in a heading. Not before React has taken over the server's page: it would trip over an element it didn't draw. */
function addFunnel(t: HTMLTableElement, th: HTMLTableCellElement, col: number) {
  if (th.hasAttribute("data-nosort") || th.querySelector(":scope > .col-filter")) return;
  const name = Array.from(th.childNodes).map((n) => (n instanceof Element ? (n.matches("button") ? "" : readText(n)) : n.nodeValue ?? "")).join("").replace(/\s+/g, " ").trim();
  if (!name) return; // a tick-box or empty heading
  if (!Object.keys(th).some((k) => k.startsWith("__reactFiber$"))) { setTimeout(rescan, 400); return; }
  const since = drawnAt.get(th) ?? Date.now();
  drawnAt.set(th, since);
  if (Date.now() - since < 300) { setTimeout(rescan, 320); return; }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "col-filter";
  btn.title = `Filter ${name}`;
  btn.setAttribute("aria-label", btn.title);
  btn.setAttribute("aria-haspopup", "dialog");
  btn.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="${FUNNEL}"/></svg>`;
  btn.addEventListener("click", () => openFilter({ t, col, name, btn }));
  th.appendChild(btn);
}

function setFilter(t: HTMLTableElement, col: number, f: ColumnFilter | null) {
  const m = filters.get(t) ?? new Map<number, ColumnFilter>();
  if (!f || isOff(f)) m.delete(col); else m.set(col, f);
  filters.set(t, m);
  remembered.set(memoryKey(t), new Map(m));
  watchFiltered(t);
  applyFilters(t);
}

/** Filter again whenever a filtered table's rows or figures change. */
function watchFiltered(t: HTMLTableElement) {
  if (watched.has(t)) return;
  watched.add(t);
  let raf = 0;
  new MutationObserver(() => {
    if (raf || !filters.get(t)?.size) return;
    raf = requestAnimationFrame(() => { raf = 0; applyFilters(t); onFiltered(t); });
  }).observe(t, { childList: true, characterData: true, subtree: true });
}

const hide = (r: HTMLTableRowElement, off: boolean) => { if (r.hasAttribute("data-col-hide") !== off) r.toggleAttribute("data-col-hide", off); };

function applyFilters(t: HTMLTableElement) {
  const f = [...(filters.get(t) ?? [])];
  let total = 0, shown = 0, totals = !!t.tFoot?.rows.length;
  for (const tb of Array.from(t.tBodies)) for (const g of groupsOf(tb)) {
    let here = 0;
    for (const b of g.blocks) {
      const ok = f.every(([col, x]) => matches(filterCell(b.lead, col), x));
      b.rows.forEach((r) => hide(r, !ok));
      if (ok) here++;
    }
    if (g.head) hide(g.head, !here && g.blocks.length > 0);
    if (g.pinned.length) totals = true;
    total += g.blocks.length;
    shown += here;
  }
  paint(t);
  note(t, f.length && total ? `${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} rows match.${totals ? " Totals still count every row." : ""}` : null);
}

const notes = new WeakMap<HTMLTableElement, HTMLDivElement>();
/** The line under a filtered table: how much is showing, and the way back. */
function note(t: HTMLTableElement, text: string | null) {
  let n = notes.get(t);
  if (!text) { n?.remove(); return; }
  if (!n) {
    n = document.createElement("div");
    n.className = "col-note";
    n.append(document.createElement("span"));
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ui-link";
    b.textContent = "Clear filters";
    b.addEventListener("click", () => { filters.get(t)?.clear(); remembered.delete(memoryKey(t)); applyFilters(t); onFiltered(t); });
    n.append(b);
    notes.set(t, n);
  }
  if (n.firstChild!.textContent !== text) n.firstChild!.textContent = text;
  const box = t.closest(".tw") ?? t; // under the frame, so it stays put when the table scrolls sideways
  if (box.nextSibling !== n) box.after(n);
}
