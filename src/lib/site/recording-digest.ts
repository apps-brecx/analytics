// Turns a session recording (rrweb events) into a short written account of what the shopper saw
// and did: for each page, what was on it, what they clicked or tapped (by the words on the
// button), what they typed into search, how far they scrolled, which popups, messages and
// cart changes appeared, and where they stopped moving. The visit analysis sends this text to
// Claude instead of video, so it can "watch" the recording at a few cents per visit.
//
// Its caller stars typed text (a search keeps its words), emails and long numbers first and leaves out
// account pages (HideTyped in record-privacy.ts). Everything here is masked once more before it leaves the server.

type Attrs = Record<string, string | number | boolean | null>;
type SnapNode = { type: number; id: number; tagName?: string; attributes?: Attrs; childNodes?: SnapNode[]; textContent?: string; isStyle?: boolean };
type Node = { id: number; parent: number | null; tag: string | null; attrs: Attrs; text: string | null; kids: number[] };
export type RrEvent = { type: number; timestamp: number; data?: unknown };

// rrweb's numbering (EventType, IncrementalSource, MouseInteractions, NodeType).
const FULL = 2, INCR = 3, META = 4;
const MUTATION = 0, MOUSEMOVE = 1, INTERACT = 2, SCROLL = 3, RESIZE = 4, INPUT = 5, TOUCHMOVE = 6, MEDIA = 7, SELECTION = 14;
const CLICK = 2, FOCUS = 5, TOUCHSTART = 7, TOUCHEND = 9;
const ELEMENT = 2, TEXT = 3;

const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "path", "link", "meta", "head"]);
const CLICKABLE = new Set(["a", "button", "input", "select", "textarea", "label", "summary", "option"]);
/** Class, id or role words that mark a popup, drawer, banner or message. */
const POPUP_RE = /(modal|popup|pop-up|dialog|drawer|toast|notification|alert|error|klaviyo|newsletter|cart-notification|cart-drawer|overlay|lightbox|banner|announcement|sticky-atc|quick-?view|upsell|offer)/i;
/** Words worth noticing when they appear on screen. */
const KEY_RE = /(sold out|out of stock|unavailable|not available|error|invalid|required|please (select|choose|enter)|try again|added to (your )?cart|item added|discount|coupon|promo code|% off|free shipping|away from free|shipping (cost|fee|rate)s?|subscribe|sign up|limit|maximum|minimum|only \d+ left|back in stock|notify me|went wrong|cannot|can't|couldn't|unable)/i;
/** Plain names for the kinds of boxes POPUP_RE finds. */
function boxName(h: string): string {
  const k = (h.match(POPUP_RE)?.[0] ?? "").toLowerCase();
  if (/klaviyo|newsletter/.test(k)) return "sign-up popup";
  if (/drawer/.test(k)) return "cart drawer";
  if (/toast|notification|alert|error/.test(k)) return "message";
  if (/banner|announcement/.test(k)) return "banner";
  if (/sticky/.test(k)) return "sticky add-to-cart bar";
  if (/quick/.test(k)) return "quick view";
  if (/upsell|offer/.test(k)) return "offer";
  return "popup";
}
const PRICE_RE = /\$\s?\d[\d,]*(\.\d{2})?/;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
/** Same masking as the recorder: emails and long digit runs become stars. */
export function maskText(s: string): string {
  return s.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, (m) => m.replace(/[^@.]/g, "*")).replace(/\d[\d\s().-]{6,}\d/g, (m) => m.replace(/\d/g, "*"));
}
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const attr = (n: Node | undefined, k: string) => { const v = n?.attrs[k]; return typeof v === "string" ? v : v == null || v === false ? "" : String(v); };
const hint = (n: Node) => `${attr(n, "id")} ${attr(n, "class")} ${attr(n, "role")} ${attr(n, "aria-modal")} ${attr(n, "name")}`;
/** Paths only: query strings can carry tokens or emails. Ad tags are kept. */
export function safePath(href: string): string {
  try {
    const u = new URL(href, "https://syruvia.com");
    const keep = [...u.searchParams].filter(([k]) => /^(utm_\w+|variant|q|page|sort_by)$/.test(k));
    return `${u.pathname}${keep.length ? `?${keep.map(([k, v]) => `${k}=${cut(v, 40)}`).join("&")}` : ""}`;
  } catch { return href.split("?")[0].slice(0, 200); }
}

type PageNote = { t: number; text: string; weight: number; click?: string; count?: number; lastT?: number };
type Page = {
  start: number; path: string; vw: number; vh: number; outline: string[]; notes: PageNote[];
  maxY: number; maxYAt: number; ups: number; lastY: number; turnY: number; dir: number; lastActive: number; seen: Set<string>;
};

/** Builds the account incrementally, so a long recording can be read one chunk at a time. */
export class RecordingDigest {
  private nodes = new Map<number, Node>();
  private root: number | null = null;
  private pages: Page[] = [];
  private meta: { href: string; width: number; height: number } | null = null;
  private lastTouch: { t: number; id: number } | null = null;
  private lastActionAt = 0;
  private lastTouchAt = -Infinity;
  events = 0;

  constructor(private sessionStart: number) {}

  private get page(): Page | undefined { return this.pages[this.pages.length - 1]; }
  private rel(t: number) { return t - this.sessionStart; }

  add(evs: RrEvent[]) {
    for (const e of evs) {
      if (!e || typeof e.timestamp !== "number") continue;
      this.events++;
      try {
        if (e.type === META) this.meta = e.data as { href: string; width: number; height: number };
        else if (e.type === FULL) this.snapshot(e);
        else if (e.type === INCR && this.page) this.incremental(e);
      } catch { /* one odd event must not spoil the rest */ }
    }
  }

  // ------------------------------------------------------------ page snapshot
  private snapshot(e: RrEvent) {
    const d = e.data as { node: SnapNode; initialOffset?: { top: number } };
    this.nodes.clear();
    this.root = d.node.id;
    this.build(d.node, null);
    const href = this.meta?.href ?? "";
    const prev = this.page;
    const path = safePath(href);
    // A second snapshot of the same page (rrweb re-snapshots on some changes) continues that page.
    if (prev && prev.path === path && e.timestamp - prev.start < 5 * 60_000 && prev.notes.length < 200) return;
    const y = d.initialOffset?.top ?? 0;
    this.pages.push({ start: e.timestamp, path, vw: this.meta?.width ?? 0, vh: this.meta?.height ?? 0, outline: this.outline(), notes: [],
      maxY: y, maxYAt: e.timestamp, ups: 0, lastY: y, turnY: y, dir: 0, lastActive: e.timestamp, seen: new Set() });
  }

  private build(n: SnapNode, parent: number | null, nextId: number | null = null) {
    const node: Node = { id: n.id, parent, tag: n.type === ELEMENT ? String(n.tagName ?? "").toLowerCase() : null, attrs: n.attributes ?? {}, text: n.type === TEXT && !n.isStyle ? n.textContent ?? "" : null, kids: [] };
    this.nodes.set(n.id, node);
    if (parent != null) {
      const kids = this.nodes.get(parent)?.kids;
      const at = kids && nextId != null ? kids.indexOf(nextId) : -1;
      if (kids) { if (at >= 0) kids.splice(at, 0, n.id); else kids.push(n.id); }
    }
    for (const c of n.childNodes ?? []) this.build(c, n.id);
  }

  private remove(id: number, top = true) {
    const n = this.nodes.get(id);
    if (!n) return;
    if (top && n.parent != null) { const kids = this.nodes.get(n.parent)?.kids; const i = kids?.indexOf(id) ?? -1; if (i >= 0) kids!.splice(i, 1); }
    for (const k of n.kids) this.remove(k, false);
    this.nodes.delete(id);
  }

  /** Words inside an element, up to a length. */
  private textOf(id: number, max = 80): string {
    let out = "";
    const walk = (nid: number) => {
      if (out.length > max) return;
      const n = this.nodes.get(nid);
      if (!n || (n.tag && SKIP_TAGS.has(n.tag))) return;
      if (n.text != null) { out += ` ${n.text}`; return; }
      for (const k of n.kids) walk(k);
    };
    walk(id);
    return cut(maskText(clean(out.replace(/[×✕✖]/g, " "))), max);
  }

  private visible(n: Node): boolean {
    for (let cur: Node | undefined = n; cur; cur = cur.parent == null ? undefined : this.nodes.get(cur.parent)) {
      if (attr(cur, "aria-hidden") === "true" || cur.attrs.hidden != null && cur.attrs.hidden !== false || /display:\s*none/.test(attr(cur, "style"))) return false;
    }
    return true;
  }

  /** The words a person would use for what they clicked: the button or link text, its label, or a description. */
  private label(id: number): string {
    let n = this.nodes.get(id);
    if (n && n.text != null && n.parent != null) n = this.nodes.get(n.parent);
    let target = n;
    for (let i = 0, cur = n; cur && i < 7; i++, cur = cur.parent == null ? undefined : this.nodes.get(cur.parent)) {
      if (cur.tag && (CLICKABLE.has(cur.tag) || /button|link|tab|option|checkbox|radio/.test(attr(cur, "role")))) { target = cur; break; }
    }
    if (!target) return "something on the page";
    const tag = target.tag ?? "element";
    const words = attr(target, "aria-label") || (tag === "select" ? attr(target, "name") || attr(target, "id") : this.textOf(target.id, 60)) || attr(target, "alt") || attr(target, "title") || attr(target, "placeholder") || attr(target, "value") || attr(target, "name");
    const kind = tag === "a" ? "link" : tag === "button" || attr(target, "role") === "button" ? "button" : tag === "input" ? `${attr(target, "type") || "text"} field` : tag === "select" ? "dropdown" : tag === "img" ? "image" : tag === "summary" ? "expandable row" : tag === "label" ? "option" : "";
    const h = tag === "a" ? attr(target, "href") : "";
    const dest = h && !/^(#|javascript:|mailto:|tel:)/i.test(h) ? safePath(h) : "";
    const href = dest && dest.split("?")[0] !== this.page?.path.split("?")[0] ? ` → ${dest}` : "";
    if (words) return `${kind ? `${kind} ` : ""}“${cut(maskText(clean(words)), 60)}”${href}`;
    const cls = attr(target, "class").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    return `${kind || tag}${cls ? ` (${cut(cls, 40)})` : ""}${href}`;
  }

  /** What was on the page when it opened: title, headings, prices, buttons and notices. */
  private outline(): string[] {
    const title: string[] = [], heads: string[] = [], prices: string[] = [], buttons: string[] = [], notices: string[] = [];
    const add = (arr: string[], s: string, max: number) => { if (s && arr.length < max && !arr.includes(s)) arr.push(s); };
    for (const n of this.nodes.values()) {
      if (n.tag === "title") add(title, this.textOf(n.id, 90), 1);
      else if (n.tag === "h1" || n.tag === "h2") { if (this.visible(n)) add(heads, this.textOf(n.id, 70), 6); }
      else if (n.tag === "button" || (n.tag === "input" && /submit|button/.test(attr(n, "type")))) { if (this.visible(n)) add(buttons, cut(maskText(clean(attr(n, "aria-label") || this.textOf(n.id, 40) || attr(n, "value"))), 40), 14); }
      else if (n.text != null) {
        const t = clean(n.text);
        if (!t || t.length > 160) continue;
        const parent = n.parent == null ? undefined : this.nodes.get(n.parent);
        if (parent?.tag && SKIP_TAGS.has(parent.tag)) continue;
        if (parent && this.popupOf(parent)) continue; // drawers and popups are usually hidden when the page opens
        if (PRICE_RE.test(t) && t.length < 40) add(prices, t, 8);
        else if (KEY_RE.test(t) && t.length < 90 && parent && this.visible(parent)) add(notices, maskText(t), 8);
      }
    }
    const out: string[] = [];
    if (title[0]) out.push(`Title: ${title[0]}`);
    if (heads.length) out.push(`Headings: ${heads.join(" | ")}`);
    if (prices.length) out.push(`Prices shown: ${prices.join(", ")}`);
    if (buttons.filter(Boolean).length) out.push(`Buttons: ${buttons.filter(Boolean).join(" | ")}`);
    if (notices.length) out.push(`Messages on the page: ${notices.join(" | ")}`);
    return out;
  }

  // ------------------------------------------------------------ what happened on the page
  /** Adds a moment. The same message is told once per page unless a key says otherwise. */
  private note(t: number, text: string, weight = 1, key = text) {
    const p = this.page!;
    if (p.seen.has(key)) return;
    p.seen.add(key);
    p.notes.push({ t, text, weight });
  }

  /** Clicks are all kept; the same thing clicked again within a few seconds becomes one line with a count. */
  private click(t: number, what: string, verb: string) {
    const p = this.page!;
    const last = p.notes[p.notes.length - 1];
    if (last?.click === what && t - (last.lastT ?? last.t) < 3000) {
      last.count = (last.count ?? 1) + 1;
      last.lastT = t;
      last.text = `${verb} ${what} ${last.count} times in ${Math.max(1, Math.round((t - last.t) / 1000))}s${last.count >= 3 ? " (repeated clicking, a sign of frustration)" : ""}`;
      last.weight = 4;
      return;
    }
    p.notes.push({ t, text: `${verb} ${what}`, weight: 3, click: what });
  }

  private active(t: number) {
    const p = this.page!;
    const gap = t - p.lastActive;
    if (gap >= 20_000) this.note(p.lastActive, `No movement for ${Math.round(gap / 1000)}s (reading, thinking or away)`, 2);
    p.lastActive = Math.max(p.lastActive, t);
  }

  private incremental(e: RrEvent) {
    const d = e.data as Record<string, unknown> & { source: number };
    const t = e.timestamp, p = this.page!;
    switch (d.source) {
      case MOUSEMOVE: case TOUCHMOVE: this.active(t); break;
      case INTERACT: {
        this.active(t);
        const id = Number(d.id), type = Number(d.type);
        // Double-clicks are left out: each of their clicks already arrives as a click.
        if (type === CLICK) {
          this.lastActionAt = t;
          this.click(t, this.label(id), t - this.lastTouchAt < 800 ? "Tapped" : "Clicked");
        } else if (type === TOUCHSTART) {
          this.lastTouchAt = t;
        } else if (type === TOUCHEND) {
          this.lastTouchAt = t;
          // Phones send a click right after the tap; the tap is noted later only if no click follows.
          this.lastTouch = { t, id };
        } else if (type === FOCUS) {
          const n = this.nodes.get(id);
          if (n?.tag === "input" || n?.tag === "textarea" || n?.tag === "select") this.note(t, `Went into the ${this.label(id)}`, 2);
        }
        break;
      }
      case SCROLL: {
        this.active(t);
        if (Number(d.id) !== this.root) {
          const n = this.nodes.get(Number(d.id));
          const box = n ? hint(n) : "";
          if (POPUP_RE.test(box)) this.note(t, `Scrolled inside the ${boxName(box)}`, 1);
          break;
        }
        const y = Number(d.y) || 0;
        const dir = Math.sign(y - p.lastY);
        if (dir && p.dir && dir !== p.dir && Math.abs(p.lastY - p.turnY) > 800) { if (p.dir > 0) p.ups++; p.turnY = p.lastY; }
        if (dir) { if (dir !== p.dir) p.turnY = p.lastY; p.dir = dir; }
        p.lastY = y;
        if (y > p.maxY) { p.maxY = y; p.maxYAt = t; }
        break;
      }
      case INPUT: {
        this.active(t);
        this.lastActionAt = t;
        const id = Number(d.id), n = this.nodes.get(id);
        if (!n) break;
        const type = attr(n, "type"), text = typeof d.text === "string" ? d.text : "";
        if (typeof d.isChecked === "boolean" && /checkbox|radio/.test(type)) { this.note(t, `${d.isChecked ? "Picked" : "Unticked"} ${this.label(id)}`, 3); break; }
        if (n.tag === "select") {
          const opt = n.kids.map((k) => this.nodes.get(k)).find((o) => o?.tag === "option" && attr(o, "value") === text);
          this.note(t, `Chose “${cut(maskText(opt ? this.textOf(opt.id, 50) : text), 50)}” in the ${this.label(id)}`, 3);
          break;
        }
        if (type === "search" || /^(q|search)$/i.test(attr(n, "name"))) { if (text && !/^\*+$/.test(text)) this.note(t, `Typed in search: “${cut(maskText(text), 50)}”`, 3); break; }
        if (type === "number" || /quantity|qty/i.test(hint(n))) { this.note(t, `Changed the quantity (${this.label(id)})`, 2); break; }
        this.note(t, `Typed in the ${this.label(id)} (what they typed is hidden)`, 1);
        break;
      }
      case RESIZE: this.note(t, `Screen changed to ${d.width}×${d.height} (turned the phone or resized the window)`, 1); break;
      case MEDIA: if (Number(d.type) === 0) this.note(t, `Played a video`, 2); break;
      case SELECTION: {
        const r = (d.ranges as { start: number }[] | undefined)?.[0];
        if (r) { const s = this.textOf(r.start, 50); if (s) this.note(t, `Highlighted text “${s}”`, 1); }
        break;
      }
      case MUTATION: this.mutation(t, d as unknown as Mutation); break;
    }
    if (this.lastTouch && t - this.lastTouch.t > 600) {
      if (this.lastActionAt < this.lastTouch.t) this.click(this.lastTouch.t, this.label(this.lastTouch.id), "Tapped");
      this.lastTouch = null;
    }
  }

  private mutation(t: number, m: Mutation) {
    for (const r of m.removes ?? []) {
      const n = this.nodes.get(r.id);
      const last = this.page?.notes[this.page.notes.length - 1];
      if (n?.tag && POPUP_RE.test(hint(n)) && this.textOf(n.id, 20) && !(last?.click && t - last.t < 1500)) this.note(t, `The ${boxName(hint(n))} went away: “${this.textOf(n.id, 60)}”`, 1);
      this.remove(r.id);
    }
    const popups = new Set<number>();
    for (const a of m.adds ?? []) {
      if (!a?.node) continue;
      this.build(a.node, a.parentId, a.nextId ?? null);
      const n = this.nodes.get(a.node.id);
      if (!n) continue;
      const box = this.popupOf(n);
      if (box) { popups.add(box.id); continue; }
      const parent = n.parent == null ? undefined : this.nodes.get(n.parent);
      if (n.text != null && parent?.tag && SKIP_TAGS.has(parent.tag)) continue;
      const words = n.text != null ? maskText(clean(n.text)) : this.textOf(n.id, 120);
      if (!words) continue;
      this.changedText(t, n, words);
    }
    // A popup arrives as many small additions; describe it once, with all its words.
    for (const id of popups) {
      const box = this.nodes.get(id);
      const words = box ? this.textOf(id, 110) : "";
      if (box && words.length >= 3 && this.visible(box)) this.note(t, `A ${boxName(hint(box))} appeared: “${words}”`, 3, `popup:${words}`);
    }
    for (const c of m.texts ?? []) {
      const n = this.nodes.get(c.id);
      if (!n) continue;
      n.text = c.value ?? "";
      this.changedText(t, n, maskText(clean(n.text)));
    }
    for (const a of m.attributes ?? []) {
      const n = this.nodes.get(a.id);
      if (!n) continue;
      const before = hint(n), wasHidden = /display:\s*none/.test(attr(n, "style"));
      const { style, ...rest } = a.attributes as Attrs & { style?: unknown };
      Object.assign(n.attrs, rest);
      // a style change arrives whole as text, or as an object with only what changed
      if (typeof style === "string") n.attrs.style = style;
      else if (style && typeof style === "object" && "display" in style) n.attrs.style = `display: ${String((style as Attrs).display || "block")}`;
      const isHidden = /display:\s*none/.test(attr(n, "style"));
      if (!n.tag || !POPUP_RE.test(before + hint(n))) continue;
      const ch = a.attributes;
      const opened = (wasHidden && !isHidden) || ("open" in ch && ch.open != null && ch.open !== false) || ch["aria-hidden"] === "false" || (typeof ch.class === "string" && /\b(active|open|is-open|is-active|visible|show|opened|animate)\b/.test(ch.class) && !/\b(active|open|is-open|is-active|visible|show|opened|animate)\b/.test(before));
      const closed = (!wasHidden && isHidden) || ("open" in ch && (ch.open == null || ch.open === false)) || ch["aria-hidden"] === "true";
      const words = this.textOf(n.id, 90);
      if (!words) continue;
      const kind = boxName(hint(n));
      if (opened) this.note(t, `A ${kind} opened: “${words}”`, 3);
      else if (closed) this.note(t, `The ${kind} closed`, 1);
    }
  }

  /** The popup, drawer or banner a node sits in, if any (a few levels up). */
  private popupOf(n: Node): Node | null {
    let cur: Node | undefined = n;
    for (let i = 0; cur && i < 6; i++, cur = cur.parent == null ? undefined : this.nodes.get(cur.parent)) {
      if (cur.tag && cur.tag !== "body" && cur.tag !== "html" && POPUP_RE.test(hint(cur))) return cur;
    }
    return null;
  }

  /** Words that showed up or changed on screen: messages, prices after a click, the cart count. */
  private changedText(t: number, n: Node, v: string) {
    if (!v || v.length > 140) return;
    const host = n.text != null && n.parent != null ? this.nodes.get(n.parent) ?? n : n;
    if (/cart|bag|basket/i.test(hint(host)) && /^\(?\d{1,3}\)?$/.test(v)) this.note(t, `Cart count changed to ${v.replace(/[()]/g, "")}`, 3, `cart:${v}:${t}`);
    else if (KEY_RE.test(v) && v.length >= 3) this.note(t, `On screen: “${cut(v, 110)}”`, 2);
    else if (PRICE_RE.test(v) && v.length < 40 && t - this.lastActionAt < 4000) this.note(t, `Price or total changed to ${v}`, 2, `price:${v}:${t}`);
  }

  // ------------------------------------------------------------ the written account
  /** The account as plain text, kept under roughly maxChars. Times are minutes:seconds from the start of the visit. */
  text(maxChars = 24_000): string {
    if (!this.pages.length) return "";
    const perPage = Math.max(12, Math.floor(160 / this.pages.length));
    const blocks = this.pages.map((p, i) => {
      const next = this.pages[i + 1];
      const end = next ? next.start : p.lastActive;
      const lines = [`Page ${i + 1} at ${mmss(this.rel(p.start))}: ${p.path}${p.vw ? ` (screen ${p.vw}×${p.vh})` : ""}`];
      for (const o of p.outline) lines.push(`  ${o}`);
      let notes = [...p.notes];
      if (notes.length > perPage) notes = notes.sort((a, b) => b.weight - a.weight || a.t - b.t).slice(0, perPage);
      notes.sort((a, b) => a.t - b.t);
      for (const n of notes) lines.push(`  ${mmss(this.rel(n.t))} ${n.text}`);
      if (p.notes.length > notes.length) lines.push(`  (${p.notes.length - notes.length} smaller moments left out)`);
      const screens = p.vh ? p.maxY / p.vh : 0;
      lines.push(`  Scrolling: ${p.maxY < 50 ? "did not scroll" : `went down about ${screens >= 1 ? `${screens.toFixed(1)} screens` : `${Math.round(p.maxY)}px`} (furthest at ${mmss(this.rel(p.maxYAt))})${p.ups ? `, scrolled back up ${p.ups} time${p.ups === 1 ? "" : "s"}` : ""}`}`);
      if (!next && end - p.lastActive < 1000) lines.push(`  Last movement on this page at ${mmss(this.rel(p.lastActive))}`);
      return lines.join("\n");
    });
    let out = blocks.join("\n\n");
    if (out.length > maxChars) out = `${out.slice(0, maxChars)}\n(the rest of the recording was cut to keep this short)`;
    return out;
  }

  get pageCount() { return this.pages.length; }
}

type Mutation = { texts?: { id: number; value: string | null }[]; attributes?: { id: number; attributes: Attrs }[]; removes?: { parentId: number; id: number }[]; adds?: { parentId: number; nextId?: number | null; node: SnapNode }[] };

/** Reads a whole recording given as the stored JSON array text of each chunk. */
export function digestChunks(chunks: string[], sessionStart: number, maxChars?: number) {
  const d = new RecordingDigest(sessionStart);
  for (const c of chunks) {
    try { const evs = JSON.parse(c) as RrEvent[]; if (Array.isArray(evs)) d.add(evs.sort((a, b) => a.timestamp - b.timestamp)); } catch { /* skip a damaged chunk */ }
  }
  return { text: d.text(maxChars), pages: d.pageCount, events: d.events };
}
