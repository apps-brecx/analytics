// Reading a table cell's text as a value to sort by. Shared by the table sorter (components/ui/TableSort.tsx) and its tests.

export type Kind = "number" | "date" | "text";
/** null = empty ("–", "", "n/a"): always sorted last, whichever way. */
export type Key = { kind: Kind; v: number; t: string } | null;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const EMPTY = /^(–|—|-|−|n\/a|none|not known|no data|pending|never|\?)?$/i;
const UNIT: Record<string, number> = { s: 1, sec: 1, secs: 1, second: 1, seconds: 1, m: 60, min: 60, mins: 60, minute: 60, minutes: 60, h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600, d: 86400, day: 86400, days: 86400, w: 604800, wk: 604800, week: 604800, weeks: 604800, mo: 2592000, month: 2592000, months: 2592000, y: 31536000, yr: 31536000, year: 31536000, years: 31536000 };
const DURATION = /^(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wk|w|months?|mo|years?|yr|y)\b/i;
const NUMBER = /^([-−+])?\s*\(?\s*([$€£])?\s*([-−])?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*([kmb](?![a-z]))?/i;

function clockSeconds(text: string): number | null {
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?/i.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  const ap = m[4]?.[0].toLowerCase();
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  return h * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}

function parseDate(text: string, now: Date): number | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  if (iso) return Date.UTC(+iso[1], +iso[2] - 1, +iso[3], +(iso[4] ?? 0), +(iso[5] ?? 0), +(iso[6] ?? 0));
  // "Dec 14", "Mon, Dec 14", "Dec 14, 2026", "Dec 14, 3:04 PM", "14 Dec 2026"
  const t = text.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, "");
  let mon = -1, day = 0, year: number | null = null;
  const md = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?/i.exec(t);
  const dm = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?(?:\s+(\d{4})\b)?/i.exec(t);
  if (md && MONTHS.includes(md[1].toLowerCase())) { mon = MONTHS.indexOf(md[1].toLowerCase()); day = +md[2]; year = md[3] ? +md[3] : null; }
  else if (dm && MONTHS.includes(dm[2].toLowerCase())) { mon = MONTHS.indexOf(dm[2].toLowerCase()); day = +dm[1]; year = dm[3] ? +dm[3] : null; }
  else {
    const us = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t);
    if (!us) return null;
    mon = +us[1] - 1; day = +us[2]; year = us[3] ? (us[3].length === 2 ? 2000 + +us[3] : +us[3]) : null;
    if (mon > 11 || day > 31) return null;
  }
  const secs = clockSeconds(t) ?? 0;
  const y = year ?? now.getFullYear();
  let at = Date.UTC(y, mon, day) + secs * 1000;
  // No year written: a date "in the future" is last year's (a table in January showing December).
  if (year == null && at > Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 2)) at = Date.UTC(y - 1, mon, day) + secs * 1000;
  return at;
}

/** The value of one cell's text. */
export function sortKey(raw: string, now = new Date()): Key {
  const k = readKey(raw, now);
  return k && { ...k, t: raw.replace(/\s+/g, " ").trim().toLowerCase() };
}

function readKey(raw: string, now: Date): { kind: Kind; v: number } | null {
  const text = raw.replace(/\s+/g, " ").trim();
  if (EMPTY.test(text)) return null;
  const lower = text.toLowerCase();
  if (/^(just now|now|today)\b/.test(lower)) return { kind: "date", v: now.getTime() };
  if (/^yesterday\b/.test(lower)) return { kind: "date", v: now.getTime() - 86400000 };
  const date = parseDate(text, now);
  if (date != null) return { kind: "date", v: date };
  // "5 min ago", "2 days ago": a time, older = smaller.
  if (/\bago\b/.test(lower)) {
    let s = 0, rest = lower, m: RegExpExecArray | null;
    while ((m = DURATION.exec(rest))) { s += Number(m[1]) * UNIT[m[2].toLowerCase()]; rest = rest.slice(m[0].length).replace(/^[\s,]+/, ""); }
    if (s) return { kind: "date", v: now.getTime() - s * 1000 };
  }
  // A clock time alone ("3:04 PM").
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*([ap]\.?m\.?)?$/i.test(text)) return { kind: "date", v: clockSeconds(text)! * 1000 };
  // A length of time: "1m 05s", "2h 3m", "45s", "3 days".
  if (DURATION.test(lower)) {
    let s = 0, rest = lower, m: RegExpExecArray | null, parts = 0;
    while ((m = DURATION.exec(rest))) { s += Number(m[1]) * UNIT[m[2].toLowerCase()]; parts++; rest = rest.slice(m[0].length).replace(/^[\s,]+/, ""); }
    // "3 orders" is not a duration; only accept when the whole leading part was time units.
    if (parts) return { kind: "number", v: s };
  }
  const n = NUMBER.exec(text);
  if (n) {
    let v = Number(n[4].replace(/,/g, ""));
    if (n[5]) v *= { k: 1e3, m: 1e6, b: 1e9 }[n[5].toLowerCase() as "k" | "m" | "b"];
    if (n[1] === "-" || n[1] === "−" || n[3] === "-" || n[3] === "−" || (text.startsWith("(") && /\)/.test(text))) v = -v;
    return { kind: "number", v };
  }
  return { kind: "text", v: 0 };
}

/** What a column holds: whichever kind most of its filled cells are. */
export function columnKind(keys: Key[]): Kind {
  const n = { number: 0, date: 0, text: 0 };
  for (const k of keys) if (k) n[k.kind]++;
  if (!n.number && !n.date && !n.text) return "text";
  return (Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]) as Kind;
}

const collator = typeof Intl !== "undefined" ? new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }) : null;

/** Compare two cells of a column of `kind`. Empty cells and cells of another kind go last, whichever way. */
export function compareKeys(a: Key, b: Key, kind: Kind, dir: "asc" | "desc"): number {
  const okA = a != null && (a.kind === kind || kind === "text"), okB = b != null && (b.kind === kind || kind === "text");
  if (!okA || !okB) return okA === okB ? 0 : okA ? -1 : 1;
  let c: number;
  if (kind === "text") c = collator ? collator.compare(a!.t, b!.t) : a!.t.localeCompare(b!.t);
  else c = a!.v - b!.v;
  return dir === "asc" ? c : -c;
}
