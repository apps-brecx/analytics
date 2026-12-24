// How Home's blocks fit together. Blocks keep the order and the widths the person chose; this decides how tall each one
// is and where it starts, so that no card is stretched far beyond what it has to show, whatever is put beside it.

/** `h` = the height its content needs, `room` = how much more it can use well (longer lists, roomier rows, a taller chart). */
export type PackItem = { span: number; h: number; room: number };
export type Placed = { col: number; top: number; h: number };

/** A difference this small is evened out even when the card has nothing to fill it with: level edges look better. */
export const LEVEL = 40;

/**
 * Left to right in rows, like the grid does by itself. When a row is full, its shorter cards grow to the tallest one if
 * they can fill the difference. If not, the row stays uneven and the next cards move up under the short ones.
 */
export function pack(items: PackItem[], cols: number, gap: number): Placed[] {
  const out: Placed[] = [], next = Array<number>(cols).fill(0), last = Array<number>(cols).fill(-1);
  let x = 0;
  const own = (i: number) => Array.from({ length: Math.min(cols, items[i].span) }, (_, k) => out[i].col + k);
  const level = () => {
    const end = Math.max(...next), open = [...new Set(last)].filter((i) => i >= 0 && out[i].top + out[i].h + gap < end);
    const fits = open.every((i) => own(i).every((c) => last[c] === i) && end - gap - out[i].top - items[i].h <= items[i].room + LEVEL);
    if (!fits) return;
    for (const i of open) { out[i].h = end - gap - out[i].top; for (const c of own(i)) next[c] = end; }
  };
  items.forEach((it, i) => {
    const span = Math.min(cols, it.span);
    if (x + span > cols) { level(); x = 0; }
    const top = Math.max(...next.slice(x, x + span));
    out.push({ col: x, top, h: it.h });
    for (let c = x; c < x + span; c++) { next[c] = top + it.h + gap; last[c] = i; }
    x += span;
  });
  level();
  // Whatever still has free space under it takes what it can fill.
  const end = Math.max(0, ...next) - gap;
  out.forEach((p, i) => {
    const mine = own(i), below = out.filter((q, j) => j !== i && q.top >= p.top + p.h && own(j).some((c) => mine.includes(c))).map((q) => q.top - gap);
    const free = Math.min(end, ...below) - p.top;
    if (free > p.h) p.h = Math.max(p.h, Math.min(free, items[i].h + items[i].room + (free - items[i].h - items[i].room <= LEVEL ? LEVEL : 0)));
  });
  return out;
}
