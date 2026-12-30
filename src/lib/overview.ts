// The wording and arithmetic behind Home's overview sections, apart from any database so they can be tested and used
// in the browser. The figures themselves are read in lib/home-overview.ts.
import { fmtDay } from "./days";

export type Tone = "good" | "warn" | "bad" | "none";
export type Pair = { now: number; was: number | null };
export const usd = (v: number) => `${v < 0 ? "\u2212" : ""}$${Math.round(Math.abs(v)).toLocaleString("en-US")}`;
export const usd2 = (v: number) => `${v < 0 ? "\u2212" : ""}$${Math.abs(v).toFixed(2)}`;
export const int = (v: number) => Math.round(v).toLocaleString("en-US");
export const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const div = (a: number, b: number) => (b ? a / b : null);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

// ------------------------------------------------------------------ how a marketing channel is doing

/** Good when at least as good as before, with 5% of slack for noise. */
export function health(now: number | null, was: number | null, better: "up" | "down" = "up"): Tone {
  if (now == null || was == null || !was) return "none";
  return (better === "up" ? now >= was * 0.95 : now <= was * 1.05) ? "good" : "warn";
}

/** A channel's state from what is left after its cost: within 10% of the spend either way counts as breaking even. */
export function channelState(profitAfterCost: number, spend: number, sales: number): { tone: Tone; label: string } {
  if (!spend) return sales > 0 ? { tone: "good", label: "Doing well" } : { tone: "none", label: "Nothing yet" };
  const r = profitAfterCost / spend;
  return r > 0.1 ? { tone: "good", label: "Doing well" } : r >= -0.1 ? { tone: "warn", label: "About break even" } : { tone: "bad", label: "Losing money" };
}

export type ChannelFigures = { sales: number; spend: number; profit: number; orders: number; newOrders: number; impressions: number; clicks: number };
/** "3 times", "twice": how many times as much, in words; null when it isn't at least about double. */
export function times(ratio: number): string | null {
  if (!Number.isFinite(ratio) || ratio < 1.9) return null;
  return ratio < 2.25 ? "twice" : `${ratio < 10 ? Number(ratio.toFixed(ratio % 1 < 0.15 || ratio % 1 > 0.85 ? 0 : 1)) : Math.round(ratio)} times`;
}

/** Sales per $1 in the last 7 days and in the days before them; null when the dates are too short to tell them apart. */
export function lastWeek(days: { sales: number; spend: number }[]): { last: number; before: number } | null {
  if (days.length < 14) return null;
  const per = (x: typeof days) => div(sum(x.map((d) => d.sales)), sum(x.map((d) => d.spend)));
  const last = per(days.slice(-7)), before = per(days.slice(0, -7));
  return last == null || before == null ? null : { last, before };
}

/** One sentence on an ad channel: the money first, then the one thing that explains or changes it most. `**x**` is bold. */
export function adSentence(t: ChannelFigures, b: ChannelFigures | null, breakEven: number, week: { last: number; before: number } | null): string {
  if (!t.spend) return t.sales > 0 ? "No ad spend in these dates; the sales come from earlier clicks." : "No ads ran in these dates.";
  const net = t.profit - t.spend, per = t.sales / t.spend, state = channelState(net, t.spend, t.sales);
  const start = state.label === "About break even" ? `${net < 0 ? "Lost" : "Made"} a little (${usd(Math.abs(net))}) after ad cost` : net < 0 ? `Lost **${usd(-net)}** after ad cost` : `Made **${usd(net)}** after ad cost`;
  const more = b && b.spend ? times(t.spend / b.spend) : null;
  if (more && b && per < b.sales / b.spend * 0.95) return `${start}. Spend is **${more} what it was** before, and every $1 brings ${usd2(per)} instead of ${usd2(b.sales / b.spend)}.`;
  if (week && Math.abs(week.last / week.before - 1) >= 0.1) {
    const up = week.last > week.before;
    const turn = up ? net < 0 && week.last >= breakEven : net > 0 && week.last < breakEven;
    return `${start}${turn ? ", but" : up === net >= 0 ? ", and" : "."} ${turn || up === net >= 0 ? "the" : "The"} last 7 days bring **${usd2(week.last)}** for every $1, ${up ? "up" : "down"} from ${usd2(week.before)} before that.`;
  }
  const was = b && b.spend && b.sales > 0 ? b.sales / b.spend : null;
  const against = was == null ? "" : Math.abs(per / was - 1) < 0.05 ? ", about the same as before" : `, ${per > was ? "up" : "down"} from ${usd2(was)}`;
  return `${start}. Every $1 brings ${usd2(per)} in sales${against}.`;
}

/** Share of emails opened in the first and last 7 days of the dates; null when short or when either week sent little. */
export function openTrend(days: { sent: number; opens: number }[]): { first: number; last: number } | null {
  if (days.length < 14) return null;
  const share = (x: typeof days) => (sum(x.map((d) => d.sent)) >= 500 ? div(sum(x.map((d) => d.opens)), sum(x.map((d) => d.sent))) : null);
  const first = share(days.slice(0, 7)), last = share(days.slice(-7));
  return first == null || last == null ? null : { first, last };
}

export function emailSentence(sales: Pair, share: number | null, opens: { first: number; last: number } | null): string {
  const r = sales.was ? sales.now / sales.was : null, x = r ? times(r) : null;
  const start = !sales.now ? "No sales from email or texts in these dates."
    : x ? `Email and texts bring **${x} the sales** of the period before.`
    : r == null ? `Email and texts bring **${pct(share ?? 0, 0)}** of all sales.`
    : Math.abs(r - 1) < 0.05 ? "Email and texts bring about the same sales as the period before."
    : `Email and texts bring **${pct(Math.abs(r - 1), 0)} ${r > 1 ? "more" : "less"}** sales than the period before.`;
  if (opens && opens.last < opens.first * 0.85) return `${start} Watch the opens: they went from ${pct(opens.first, 0)} in the first week to ${pct(opens.last, 0)} in the last.`;
  if (opens && opens.last > opens.first * 1.15) return `${start} More people open them too: ${pct(opens.last, 0)} in the last week, ${pct(opens.first, 0)} in the first.`;
  return start;
}

/** Bars by day, or by week once there are too many days to tell apart. */
export function bars<T extends { day: string }>(days: T[], keys: (keyof T)[], max = 62): { unit: "day" | "week"; rows: { label: string; v: number[] }[] } {
  const row = (part: T[]) => ({ label: part.length > 1 ? `${fmtDay(part[0].day, false)} to ${fmtDay(part[part.length - 1].day, false)}` : fmtDay(part[0].day, false), v: keys.map((k) => sum(part.map((d) => Number(d[k])))) });
  if (days.length <= max) return { unit: "day", rows: days.map((d) => row([d])) };
  const out: { label: string; v: number[] }[] = [];
  for (let end = days.length; end > 0; end -= 7) out.unshift(row(days.slice(Math.max(0, end - 7), end)));
  return { unit: "week", rows: out };
}

// ------------------------------------------------------------------ website

export const STEPS = ["Visited", "Looked at a product", "Added to cart", "Started checkout", "Bought"];
/** The step after the cart where the largest share leaves: those people wanted to buy, so it is the one worth fixing first. */
export function worstStep(s: number[]): number | null {
  const lost = [2, 3].map((i) => ({ i, share: s[i] ? 1 - s[i + 1] / s[i] : 0 })).sort((a, b) => b.share - a.share)[0];
  return lost.share > 0 ? lost.i : null;
}
export type Who = "all" | "mobile" | "desktop";
export function funnelSentence(who: Who, all: Record<Who, number[]>): string {
  const s = all[who];
  if (!s[0]) return "No visits in these dates.";
  const of100 = (v: number) => { const x = (v / s[0]) * 100; return x >= 1 || x === 0 ? String(Math.round(x)) : "fewer than 1"; };
  const start = `${who === "mobile" ? "On phones, " : who === "desktop" ? "On computers, " : ""}${who === "all" ? "Of" : "of"} every 100 visits, ${of100(s[2])} add to cart and **${of100(s[4])} buy**`;
  if (who !== "all") {
    const o = all[who === "mobile" ? "desktop" : "mobile"], mine = s[4] / s[0], theirs = o[0] ? o[4] / o[0] : 0;
    const name = who === "mobile" ? "computers" : "phones";
    if (theirs && mine < theirs * 0.8) return `${start}, fewer than on ${name}.`;
    if (theirs && mine > theirs * 1.25) return `${start}, more than on ${name}.`;
    return `${start}.`;
  }
  const w = worstStep(s);
  if (w == null) return `${start}.`;
  const lost = 1 - s[w + 1] / s[w];
  return `${start}. ${lost > 0.5 ? "More than half" : pct(lost, 0)} of the ${w === 2 ? "carts never reach checkout" : "checkouts are not finished"}.`;
}

export type PathCounts = { visits: number[]; wait: number[] };
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Orders by visits before buying (1, 2, 3, 4+) and by time from the first visit (an hour, same day, 1-3, 3-7 days, longer). */
export function pathCounts(paths: { channels: string[]; ts: number; firstTs: number | null }[]): PathCounts {
  const visits = [0, 0, 0, 0], wait = [0, 0, 0, 0, 0];
  for (const p of paths) {
    if (!p.channels.length || p.firstTs == null) continue;
    visits[Math.min(p.channels.length, 4) - 1]++;
    const w = p.ts - p.firstTs;
    wait[w < HOUR ? 0 : w < DAY ? 1 : w < 3 * DAY ? 2 : w < 7 * DAY ? 3 : 4]++;
  }
  return { visits, wait };
}

// ------------------------------------------------------------------ Google searches

export type SearchGroup = "ours" | "flavor" | "brand" | "unknown";
export const SEARCH_GROUPS: Record<SearchGroup, string> = { ours: "Syruvia by name", flavor: "A flavor or product", brand: "Another brand", unknown: "Google didn't say" };
/** Other syrup and drink-mix makers people name in searches. */
const BRANDS = /\b(torani|monin|da ?vinci|1883|1888|skinny ?(mix(es)?|syrups?|girl)|jordan'?s|starbucks|matteo'?s?|amoretti|barista 22|ghirardelli|hollander|sonoma syrup|routin|maison routin|fabbri|teisseire|holy kakow|hershey'?s?|coffee ?mate|nespresso|dunkin'?|amazon|walmart|costco|target)\b/;

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** Our name, however it is spelled ("syrubia", "suruvia", "siruvia"): within 2 letters of it, or 3 when it ends like it. */
const isOurs = (w: string) => w.startsWith("s") && w.length >= 5 && !/^syrups?$/.test(w) && distance(w, "syruvia") <= (/[vb]ia$/.test(w) ? 3 : 2);

export function searchGroup(q: string | null | undefined): SearchGroup {
  const s = (q ?? "").toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!s) return "unknown";
  const words = s.split(" ");
  if (words.some((w, i) => isOurs(w) || (i > 0 && isOurs(words[i - 1] + w)))) return "ours";
  return BRANDS.test(s) ? "brand" : "flavor";
}

export type SearchRow = { group: SearchGroup; visits: number; orders: number; sales: number };
export function searchSentence(rows: SearchRow[]): string {
  const named = rows.filter((r) => r.group !== "unknown" && r.visits), ours = rows.find((r) => r.group === "ours"), rest = rows.find((r) => r.group === "flavor");
  if (!named.length) return "Google has not told us any searches for these dates.";
  const top = [...named].sort((a, b) => b.visits - a.visits)[0];
  const what = top.group === "ours" ? "for **Syruvia by name**" : top.group === "brand" ? "for **another brand**" : "for **a flavor or product**";
  const a = ours?.visits ? ours.orders / ours.visits : 0, b = rest?.visits ? rest.orders / rest.visits : 0;
  const x = a && b ? times(a / b) : null;
  const start = `Most people from Google search ${what}`;
  if (x) return top.group === "ours" ? `${start}, and they buy ${x} as often as people looking for a flavor.` : `${start}, but people who search for Syruvia by name buy **${x} as often**.`;
  return `${start}.`;
}

// ------------------------------------------------------------------ first pages

const nice = (h: string) => { const s = h.replace(/[-_]+/g, " ").trim(); return s ? s[0].toUpperCase() + s.slice(1) : h; };
/** A store address as a person would name it. */
export function pageName(path: string, products: Map<string, string>): string {
  if (path === "/") return "Home page";
  const [, kind, handle, sub] = path.split("/");
  if (kind === "products" && handle) return products.get(handle) ?? nice(handle);
  if (kind === "collections") return handle && handle !== "all" ? `${nice(handle)} (collection)` : "All products";
  if (kind === "pages" && handle) return nice(handle);
  if (kind === "blogs" && sub) return `${nice(sub)} (blog)`;
  return nice(path.replace(/^\/+/, "").replace(/\//g, ", "));
}

// ------------------------------------------------------------------ products

/** Tell products with the same name apart by the part of their addresses that differs ("Pick your flavors: sugar free 6 pack"). */
export function tellApart<T extends { title: string; handle: string | null }>(rows: T[]): T[] {
  const by = new Map<string, T[]>();
  for (const r of rows) by.set(r.title, [...(by.get(r.title) ?? []), r]);
  return rows.map((r) => {
    const same = by.get(r.title)!, handles = [...new Set(same.map((x) => x.handle).filter((h): h is string => !!h))];
    if (handles.length < 2 || !r.handle) return r;
    const parts = handles.map((h) => h.split("-"));
    let k = 0;
    while (parts.every((p) => p.length > k + 1 && p[k] === parts[0][k])) k++;
    return { ...r, title: `${r.title}: ${r.handle.split("-").slice(k).join(" ").replace(/\bpk\b/, "pack")}` };
  });
}

export type StockIn = { stock: number; sold30: number };
/** Days the stock lasts at the speed of the last 30 days; null for packs made to order, whose stock is not counted (it only ever goes down). */
export function daysLeft({ stock, sold30 }: StockIn): number | null {
  if (sold30 <= 0 || (stock < 0 && -stock > sold30 * 0.5)) return null;
  return Math.max(0, Math.floor(stock / (sold30 / 30)));
}

// ------------------------------------------------------------------ when people buy

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const BLOCKS = ["12 to 4 AM", "4 to 8 AM", "8 AM to 12 PM", "12 to 4 PM", "4 to 8 PM", "8 PM to 12 AM"];
export type HourRow = { day: string; hour: number; orders: number; sales: number };
const weekday = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
const clock = (h: number) => `${h % 12 || 12}`, half = (h: number) => (h % 24 < 12 ? "AM" : "PM");
/** "8 to 11 PM", "10 AM to 1 PM" */
export const hoursLabel = (from: number, to: number) => (half(from) === half(to) ? `${clock(from)} to ${clock(to)} ${half(to)}` : `${clock(from)} ${half(from)} to ${clock(to)} ${half(to)}`);
/** The same day in steps of two hours, for dates too short to compare weekdays. */
export const PAIRS = Array.from({ length: 12 }, (_, i) => hoursLabel(i * 2, i * 2 + 2));

export type Times = { days: number; weekday: { orders: number; sales: number }[] | null; blocks: { orders: number; sales: number }[]; pairs: { orders: number; sales: number }[]; say: string; note: string | null };
/** Averages per weekday and per part of the day over whole days, and which weekdays one big day makes look better than they are. */
export function bestTimes(rows: HourRow[], days: string[]): Times {
  const N = Math.max(1, days.length), inRange = new Set(days), mine = rows.filter((r) => inRange.has(r.day));
  const steps = (size: number) => Array.from({ length: 24 / size }, (_, i) => { const x = mine.filter((r) => Math.floor(r.hour / size) === i); return { orders: sum(x.map((r) => r.orders)) / N, sales: sum(x.map((r) => r.sales)) / N }; });
  const blocks = steps(4), pairs = steps(2);
  const byHour = Array.from({ length: 24 }, (_, h) => sum(mine.filter((r) => r.hour === h).map((r) => r.orders)));
  const win = Array.from({ length: 22 }, (_, h) => ({ h, n: byHour[h] + byHour[h + 1] + byHour[h + 2] })).sort((a, b) => b.n - a.n || a.h - b.h);
  const first = win[0], second = win.find((w) => Math.abs(w.h - first.h) > 3);
  const total = sum(byHour);
  const say = !total ? "No orders in these dates."
    : `People buy most from **${hoursLabel(first.h, first.h + 3)}**${second && second.n > (total * 3) / 24 ? ` and from **${hoursLabel(second.h, second.h + 3)}**` : ""}.`;
  if (days.length < 7) return { days: days.length, weekday: null, blocks, pairs, say, note: null };
  const perDay = new Map(days.map((d) => [d, { orders: 0, sales: 0 }]));
  for (const r of mine) { const x = perDay.get(r.day)!; x.orders += r.orders; x.sales += r.sales; }
  const week = WEEKDAYS.map((_, i) => days.filter((d) => weekday(d) === i));
  const avg = week.map((ds) => ({ orders: sum(ds.map((d) => perDay.get(d)!.orders)) / Math.max(1, ds.length), sales: sum(ds.map((d) => perDay.get(d)!.sales)) / Math.max(1, ds.length) }));
  const usual = median([...perDay.values()].map((x) => x.orders));
  const skew = week.flatMap((ds, i) => {
    const big = ds.filter((d) => perDay.get(d)!.orders > Math.max(10, usual * 1.6)), rest = ds.filter((d) => !big.includes(d));
    return big.length && rest.length ? [{ i, lift: avg[i].orders / Math.max(1, sum(rest.map((d) => perDay.get(d)!.orders)) / rest.length), big, usual: sum(rest.map((d) => perDay.get(d)!.orders)) / rest.length }] : [];
  }).filter((x) => x.lift > 1.15).sort((a, b) => b.lift - a.lift).slice(0, 2);
  const note = skew.length ? skew.map((x) => `${WEEKDAYS[x.i]} looks high because of ${x.big.map((d) => `${fmtDay(d, false)} (${int(perDay.get(d)!.orders)} orders)`).join(" and ")}; other ${WEEKDAYS[x.i]}s bring about ${int(x.usual)}.`).join(" ") : null;
  return { days: days.length, weekday: avg, blocks, pairs, say, note };
}

/**
 * Opens, clicks and unsubscribes are counted on the day they happen, mostly for emails sent on earlier days. Against only
 * today's sends that gave "3960% opened" (Dec 30), so for today alone, or whenever more was opened than sent, show the
 * counts instead of a share.
 */
export const emailCountsOnly = (range: { from: string; to: string }, today: string, opens: number, sent: number) => (range.from === today && range.to === today) || opens > sent;
