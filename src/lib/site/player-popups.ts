// Finds the Klaviyo popups in a recording: when one opened, moved to its next step, and closed. The video
// always held them, but nothing on the page said so, and "Skip idle" jumped over them: a shopper reading a
// popup doesn't move, so that stretch counted as idle. Read from the recording itself, so it works for
// every recording already saved.
import type { RecEvent } from "./player-timeline";

export type PopupMoment = { /** Milliseconds since 1970, like the events. */ t: number; what: "open" | "step" | "close"; /** The popup's headline. */ text: string; /** For a close: what they pressed to close it, "" when nothing was pressed. */ by?: string };
/** A click or tap, where it landed on the screen, and the words of the popup button it hit. */
export type Press = { t: number; x: number; y: number; touch: boolean; popup: string | null };

type Attrs = Record<string, unknown>;
type SnapNode = { id: number; tagName?: string; attributes?: Attrs; childNodes?: SnapNode[]; textContent?: string };
type Kept = { parent: number | null; tag: string; attrs: Attrs; text: string };
type Mutation = { source?: number; type?: number; id?: number; x?: number; y?: number; adds?: { parentId: number; node: SnapNode }[]; removes?: { id: number }[]; attributes?: { id: number; attributes: Attrs }[] };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const isForm = (n: Kept) => /^klaviyo-form-/.test(str(n.attrs["data-testid"])) || /(^|\s)klaviyo-form(\s|$)/.test(str(n.attrs.class));
/** The box a popup sits in. A sign-up form that is part of the page (the footer's) has none. */
const isBox = (n: Kept) => n.attrs.role === "dialog" || /^(POPUP|FLYOUT|FULLSCREEN|BANNER)$/i.test(str(n.attrs["data-testid"]));

/** One property of a recorded style change: rrweb sends the whole style as text, or only what changed as an object. */
function styleValue(style: unknown, prop: string): string | null {
  if (typeof style === "string") return new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(style)?.[1].trim() ?? "";
  if (style && typeof style === "object" && prop in style) { const v = (style as Attrs)[prop]; return str(Array.isArray(v) ? v[0] : v); }
  return null; // not part of this change
}

const CLICK = 2, TOUCHSTART = 7, TOUCHEND = 9;
/** Closing follows the press by the time Klaviyo takes to react (it may wait for its server after a sign-up). */
const PRESS_MS = 2500;

/** Every popup moment of a visit, in order. */
export const popupMoments = (events: RecEvent[]): PopupMoment[] => readPopups(events).moments;

/** Every popup moment, and every click or tap of the visit. */
export function readPopups(events: RecEvent[]): { moments: PopupMoment[]; presses: Press[] } {
  const out: PopupMoment[] = [], presses: Press[] = [];
  let lastTouch = -Infinity;
  let nodes = new Map<number, Kept>();
  /** The form on screen: its node, its box, and whether the box is showing. */
  let form: number | null = null, box: number | null = null, showing = false, title = "";

  const keep = (n: SnapNode, parent: number | null, added: number[]) => {
    nodes.set(n.id, { parent, tag: str(n.tagName).toLowerCase(), attrs: { ...(n.attributes ?? {}) }, text: str(n.textContent) });
    added.push(n.id);
    for (const c of n.childNodes ?? []) keep(c, n.id, added);
  };
  const up = (id: number | null, test: (n: Kept, id: number) => boolean): number | null => {
    for (let cur = id, i = 0; cur != null && i < 60; i++) { const n = nodes.get(cur); if (!n) return null; if (test(n, cur)) return cur; cur = n.parent; }
    return null;
  };
  const headline = (f: number, b: number, added: number[]) => {
    const words = new Map<number, string>();
    for (const id of added) {
      const n = nodes.get(id);
      if (!n?.text || up(id, (_, x) => x === f) == null) continue;
      const h = up(n.parent, (p) => /^h[1-6]$/.test(p.tag));
      if (h != null) words.set(h, clean(`${words.get(h) ?? ""} ${n.text}`));
    }
    return [...words.values()].find(Boolean) ?? clean(str(nodes.get(b)?.attrs["aria-label"]));
  };
  const words = (id: number) => { // the text of a button: its nodes point up to it
    const label = str(nodes.get(id)?.attrs["aria-label"]);
    if (label) return clean(label);
    const t: string[] = [];
    for (const [k, n] of nodes) if (n.text && n.tag !== "style" && up(k, (_, x) => x === id) != null) t.push(n.text);
    return clean(t.join(" ")).slice(0, 60);
  };
  /** What a press inside the open popup hit; null when it was not in the popup. */
  const hit = (id: number): string | null => {
    if (!showing || box == null || up(id, (_, x) => x === box) == null) return null;
    if (id === box) return "outside the popup";
    if (up(id, (n) => /klaviyo-close-form/.test(str(n.attrs.class))) != null) return "X";
    const b = up(id, (n) => n.tag === "button" || n.tag === "a" || n.attrs.role === "button");
    if (b != null) return words(b) || "a button";
    const f = nodes.get(id);
    return f && /^(input|textarea|select)$/.test(f.tag) ? clean(str(f.attrs.placeholder)) || "a field" : "";
  };
  const close = (t: number) => {
    if (showing) { const p = presses[presses.length - 1]; out.push({ t, what: "close", text: title, by: p?.popup && t - p.t < PRESS_MS ? p.popup : "" }); }
    showing = false;
  };
  /** Looks for a popup's form among nodes that were just added. */
  const look = (added: number[], t: number) => {
    for (const id of added) {
      const n = nodes.get(id);
      if (!n || !isForm(n)) continue;
      const b = up(n.parent, isBox);
      if (b == null) continue;
      form = id; box = up(b, (x) => x.attrs.role === "dialog") ?? b; title = headline(id, box, added);
      return true;
    }
    return false;
  };
  const hidden = (id: number) => up(id, (n) => styleValue(n.attrs.style, "display") === "none") != null;
  const open = (t: number) => { if (!showing) out.push({ t, what: "open", text: title }); showing = true; };

  for (const e of events) {
    const t = e.timestamp;
    if (e.type === 2) { // a new page: its popups are gone, and it can start with one open
      nodes = new Map(); form = box = null; showing = false; title = "";
      const root = (e.data as { node?: SnapNode } | undefined)?.node, added: number[] = [];
      if (root) keep(root, null, added);
      if (look(added, t) && !hidden(form!)) open(t);
      continue;
    }
    const m = e.data as Mutation | undefined;
    if (e.type === 3 && m?.source === 2 && m.id != null) {
      // a tap is a touch, then often a click a moment later: one press
      if (m.type === TOUCHEND) lastTouch = t;
      if (m.type === TOUCHSTART || (m.type === CLICK && t - lastTouch > 800)) presses.push({ t, x: Number(m.x) || 0, y: Number(m.y) || 0, touch: m.type === TOUCHSTART, popup: hit(m.id) });
      if (m.type === TOUCHSTART) lastTouch = t;
      continue;
    }
    if (e.type !== 3 || m?.source !== 0) continue;
    let gone = false;
    for (const r of m.removes ?? []) {
      if (form != null && up(form, (_, x) => x === r.id) != null) gone = true;
      if (gone && form != null) { nodes.delete(form); form = null; }
      nodes.delete(r.id);
    }
    const added: number[] = [];
    for (const a of m.adds ?? []) if (a?.node) keep(a.node, a.parentId, added);
    let leaving = false;
    for (const a of m.attributes ?? []) {
      const n = nodes.get(a.id);
      if (!n) continue;
      const { style, ...rest } = a.attributes ?? {};
      Object.assign(n.attrs, rest);
      if (style === undefined) continue;
      const display = styleValue(style, "display");
      if (display != null) n.attrs.style = `display: ${display || "block"}`;
      // Klaviyo fades a popup out for about 1.5 s after the shopper closes it: the fade is when they closed it
      if (a.id === box && /^klaviyo-\w*out/.test(styleValue(style, "animation-name") ?? "")) leaving = true;
    }
    const before = title;
    const found = added.length ? look(added, t) : false;
    if (found && !leaving) {
      if (hidden(form!)) close(t);
      else if (!showing) open(t);
      else if (title !== before || gone) out.push({ t, what: "step", text: title });
      continue;
    }
    if (gone || leaving || (form != null && showing && hidden(form))) close(t);
    // opened again, for example from the small "Claim 15% off" tab (not while it is still fading out)
    else if (form != null && !showing && (m.attributes ?? []).some((a) => a.id === box && (styleValue(a.attributes?.style, "display") || "none") !== "none") && !hidden(form)) open(t);
  }
  return { moments: out, presses };
}

/** A popup moment in the step list's words. */
export function popupLabel(p: PopupMoment): string {
  const q = p.text ? `: “${p.text}”` : "";
  return p.what === "open" ? `Klaviyo popup opened${q}` : p.what === "step" ? `Klaviyo popup, next step${q}`
    : p.by === "X" ? "Klaviyo popup closed with the X" : p.by === "outside the popup" ? "Klaviyo popup closed by pressing outside it"
    : p.by ? `Klaviyo popup closed after “${p.by}”` : p.by === "" ? "Klaviyo popup closed, nothing pressed" : "Klaviyo popup closed";
}
