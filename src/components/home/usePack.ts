"use client";
import { useEffect, useLayoutEffect, type RefObject } from "react";
import { pack } from "@/lib/home-pack";

const COLS = 12, ROW = 14;
/** What gets roomier when a card is taller than it needs to be. */
const GROW = ".ov-row:not(.is-head), .ov-kv, .ov-pb, .ov-cust, .ov-todo > li";
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Room a block can fill: rows kept back for it, a bit of air around each row, and whatever a chart says it can take. */
function room(el: HTMLElement): number {
  let n = 0;
  el.querySelectorAll<HTMLElement>(".ov-extra > *").forEach((x) => { n += x.offsetHeight; });
  el.querySelectorAll<HTMLElement>("[data-room]").forEach((x) => { n += Number(x.dataset.room) || 0; });
  // Side by side rows (two lists, the health lines in a wide card) grow together, so they count once.
  const lines = new Set([...el.querySelectorAll<HTMLElement>(GROW)].filter((x) => !x.closest(".ov-extra")).map((x) => Math.round(x.getBoundingClientRect().top)));
  return n + lines.size * ROW;
}

function layout(grid: HTMLElement) {
  const els = [...grid.children].filter((x): x is HTMLElement => x instanceof HTMLElement);
  // Read every block at the height its content needs, then place them; the browser only paints the end result.
  grid.classList.remove("is-packed");
  grid.classList.add("is-measuring");
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 12;
  const items = els.map((el) => ({ span: Number(getComputedStyle(el).getPropertyValue("--span")) || COLS, h: Math.ceil(el.getBoundingClientRect().height), room: Math.floor(room(el)) }));
  grid.classList.remove("is-measuring");
  pack(items, COLS, gap).forEach((p, i) => {
    els[i].style.setProperty("--col", String(p.col + 1));
    els[i].style.setProperty("--row", `${p.top + 1} / span ${Math.max(1, p.h)}`);
  });
  grid.classList.add("is-packed");
  // "Show all" has nothing to add when every row already fits.
  const full = [...grid.querySelectorAll<HTMLElement>(".ov-extra")].map((x) => [x, [...x.children].reduce((a, c) => a + (c as HTMLElement).offsetHeight, 0) <= x.clientHeight + 1] as const);
  for (const [x, all] of full) x.toggleAttribute("data-full", all);
}

/** Fits Home's blocks together (lib/home-pack.ts) and again whenever the page's width or what a block shows changes. */
export function usePack(ref: RefObject<HTMLDivElement>, blocks: unknown) {
  useIsoLayoutEffect(() => { if (ref.current) layout(ref.current); }, [ref, blocks]);
  useEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    let frame = 0, width = grid.clientWidth;
    const again = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => layout(grid)); };
    const size = new ResizeObserver(() => { if (grid.clientWidth !== width) { width = grid.clientWidth; again(); } });
    size.observe(grid);
    // Charts redraw at whatever size they get and show tips while pointing: neither changes how tall a block is.
    const inChart = (n: Node) => Boolean((n instanceof Element ? n : n.parentElement)?.closest(".ov-chart, .hb-chart"));
    const seen = new MutationObserver((list) => { if (list.some((m) => !inChart(m.target))) again(); });
    seen.observe(grid, { childList: true, subtree: true, characterData: true });
    let on = true;
    document.fonts?.ready.then(() => { if (on) again(); });
    return () => { on = false; cancelAnimationFrame(frame); size.disconnect(); seen.disconnect(); };
  }, [ref]);
}
