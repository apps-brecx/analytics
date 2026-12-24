// Pages that must never be session-recorded. The same pattern is inlined in public/p.js and
// public/rec-core.js (those files are served as plain scripts and cannot import this module).
// A locale prefix such as /en/ or /en-us/ is allowed. Account pages are recorded, except the ones that set a password
// (their address holds a one-time key).
export const UNRECORDED_PATH_SOURCE = String.raw`^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:challenge|checkouts?|orders|account\/(?:reset|activate|invalid_token)|tools|\d+\/(?:checkouts|orders))(?:\/|$)`;

export const UNRECORDED_PATH = new RegExp(UNRECORDED_PATH_SOURCE, "i");

/** True for checkout, password-setting and the other pages the recorder must skip. Query strings are ignored. */
export function isUnrecordedPath(path: string | null | undefined): boolean {
  if (!path) return false;
  return UNRECORDED_PATH.test(path.split("?")[0].split("#")[0]);
}

/** Account pages show a shopper's name, address and orders. Recorded for the owner, left out of everything below. */
const ACCOUNT_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:\d+\/)?account(?:\/|$)/i;
export const isAccountPath = (path: string | null | undefined) => !!path && ACCOUNT_PATH.test(path.split("?")[0].split("#")[0]);

type Attrs = Record<string, unknown>;
type SnapNode = { type: number; id: number; tagName?: string; attributes?: Attrs; childNodes?: SnapNode[]; textContent?: string; isStyle?: boolean };
type Ev = { type: number; timestamp: number; data?: unknown };
type Field = { tag: string; type: string; search: boolean };

const stars = (t: string) => t.replace(/[^\n]/g, "*");
/** Emails and long numbers become stars; other words stay. */
export function starContacts(t: string): string {
  return t.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, (m) => m.replace(/[^@.]/g, "*")).replace(/\d[\d\s().-]{6,}\d/g, (m) => m.replace(/\d/g, "*"));
}

/**
 * Recordings hold what shoppers type (all but card details and passwords), for the owner's player only. Whatever
 * leaves the dashboard (the recording bot's API, the text sent to Claude) and the heat map goes through this first:
 * typed text becomes stars, except a search, and so do emails and long numbers on the page. Feed it a visit's events
 * in order; it remembers which elements are fields.
 */
export class HideTyped {
  private fields = new Map<number, Field>();
  private areaText = new Set<number>();
  private known = new Set<number>();

  /** A new page: ids start over. Without its first copy, every field on it is unknown and gets starred. */
  reset() { this.fields.clear(); this.areaText.clear(); this.known.clear(); }

  /** Changes the events in place. */
  apply<T extends Ev>(events: T[]): T[] {
    for (const e of events) {
      const d = e.data as Record<string, unknown> | undefined;
      if (!d) continue;
      if (e.type === 2) { this.reset(); this.node(d.node as SnapNode, false); }
      else if (e.type === 3 && d.source === 0) this.mutation(d);
      else if (e.type === 3 && d.source === 5 && typeof d.text === "string") d.text = this.typed(Number(d.id), d.text);
    }
    return events;
  }

  private typed(id: number, text: string): string {
    const f = this.fields.get(id);
    if (!f) return stars(text);
    if (f.search || f.tag === "select" || /^(checkbox|radio|button|submit|reset|image|file|range|color)$/.test(f.type)) return starContacts(text);
    return stars(text);
  }

  private node(n: SnapNode | undefined, inArea: boolean) {
    if (!n) return;
    this.known.add(n.id);
    const tag = String(n.tagName ?? "").toLowerCase(), a = n.attributes;
    if (n.type === 2 && a && /^(input|textarea|select)$/.test(tag)) {
      const s = (k: string) => String(a[k] ?? "").toLowerCase();
      this.fields.set(n.id, { tag, type: s("type"), search: s("type") === "search" || /^(q|search)$/.test(s("name")) || s("role") === "searchbox" });
      if (typeof a.value === "string") a.value = this.typed(n.id, a.value);
    }
    if (typeof n.textContent === "string" && !n.isStyle) {
      if (inArea) this.areaText.add(n.id);
      n.textContent = inArea ? stars(n.textContent) : starContacts(n.textContent);
    }
    for (const c of n.childNodes ?? []) this.node(c, inArea || tag === "textarea");
  }

  private mutation(d: Record<string, unknown>) {
    for (const a of (d.adds as { parentId: number; node: SnapNode }[] | undefined) ?? []) this.node(a.node, this.fields.get(a.parentId)?.tag === "textarea");
    for (const t of (d.texts as { id: number; value: string | null }[] | undefined) ?? [])
      if (typeof t.value === "string") t.value = this.areaText.has(t.id) || !this.known.has(t.id) ? stars(t.value) : starContacts(t.value);
    for (const m of (d.attributes as { id: number; attributes: Attrs }[] | undefined) ?? [])
      if (typeof m.attributes?.value === "string" && (this.fields.has(m.id) || !this.known.has(m.id))) m.attributes.value = this.typed(m.id, m.attributes.value);
  }
}
