// "Replay" on a recorded visit's step: works out what the store looked like for that shopper just
// before the step (page, cart, discount code, screen size, how far down the page, what they clicked)
// and packs it into a link. The store page opened with that link rebuilds it (public/store-replay.js).
// Everything travels after the "#", which browsers never send to any server.

import { typedCode } from "./checkout-screen";

export type CartLine = { v: string; q: number; p?: Record<string, string>; sp?: string };
export type Click = { sel?: string; y?: number };
/** What the visit's events say, sent to the page once; the link for a step is worked out in the browser. */
export type Scene = {
  pages: { t: number; url: string }[];
  carts: { t: number; items: CartLine[]; codes: string[] }[];
  codes: { t: number; code: string }[];
  clicks: ({ t: number } & Click)[];
};
export type Spot = { w: number; h: number; y: number };
/** cart: where it came from. "saved": the store's own cart, saved with the visit. "video": read off the recorded
 *  page. "unknown": the shopper had added something, but nothing says what. */
export type Scenario = { path: string; items: CartLine[]; codes: string[]; cart: "saved" | "video" | "unknown" | "empty"; w: number; h: number; y: number; click: Click | null; label: string };

type Ev = { ts: Date; type: string; url?: string | null; path?: string | null; props: unknown };
type P = Record<string, unknown>;
const STORE = "https://syruvia.com";
const text = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

function cartLines(v: unknown): CartLine[] {
  if (!Array.isArray(v)) return [];
  const out: CartLine[] = [];
  for (const raw of v.slice(0, 40)) {
    const x = (raw ?? {}) as P, id = String(x.v ?? ""), q = Math.round(Number(x.q));
    if (!/^\d{5,20}$/.test(id) || !(q > 0 && q < 1000)) continue;
    const line: CartLine = { v: id, q };
    if (x.p && typeof x.p === "object") {
      const p = Object.fromEntries(Object.entries(x.p as P).filter(([, s]) => typeof s === "string" || typeof s === "number").slice(0, 30).map(([k, s]) => [k.slice(0, 80), String(s).slice(0, 200)]));
      if (Object.keys(p).length) line.p = p;
    }
    if (x.sp != null && /^\d{3,20}$/.test(String(x.sp))) line.sp = String(x.sp);
    out.push(line);
  }
  return out;
}

export function sceneOf(events: Ev[]): Scene {
  const s: Scene = { pages: [], carts: [], codes: [], clicks: [] };
  for (const [i, e] of events.entries()) {
    const p = (e.props ?? {}) as P, t = e.ts.getTime();
    if (e.type === "page_view") s.pages.push({ t, url: e.url || e.path || "/" });
    else if (e.type === "cart") s.carts.push({ t, items: cartLines(p.items), codes: (Array.isArray(p.codes) ? p.codes : []).filter((c): c is string => typeof c === "string").map((c) => c.slice(0, 60)).slice(0, 5) });
    else if (e.type === "discount_tried" && text(p.code, 60)) s.codes.push({ t, code: text(p.code, 60) });
    else if (e.type === "ck_field") { const c = typedCode(events, i); if (c?.code) s.codes.push({ t, code: c.code.slice(0, 60) }); }
    else if (e.type === "click" || e.type === "rage_click" || e.type === "dead_click") s.clicks.push({ t, sel: text(p.sel, 400) || undefined, y: typeof p.y === "number" ? p.y : undefined });
  }
  return s;
}

// Marks that say which ad or email a shopper came from, or who they are. A replay must not carry them: the ad
// platform would count another click, and Klaviyo (_kx) would take whoever replays it for that shopper.
const DROP = /^(fbclid|gclid|gbraid|wbraid|dclid|ttclid|sccid|msclkid|epik|twclid|li_fat_id|rdt_cid|irclickid|srsltid|_kx|_gl|_ga|_gac|mc_eid|mc_cid|sa_internal|key|token|checkout\[.*|customer.*)$/i;

/** The step's page as a store path. Checkout can't be reopened (it belongs to that shopper), so it becomes a new one with the same cart. */
export function storePath(url: string): string {
  let u: URL;
  try { u = new URL(url, STORE); } catch { return "/"; }
  if (/\/(checkouts?|orders)(\/|$)/i.test(u.pathname)) return "/checkout";
  for (const k of [...u.searchParams.keys()]) if (DROP.test(k)) u.searchParams.delete(k);
  return `/${u.pathname.replace(/^\/+/, "")}${u.search}`;
}

const lastBefore = <T extends { t: number }>(rows: T[], t: number): T | undefined => {
  let r: T | undefined;
  for (const x of rows) if (x.t < t && (!r || x.t >= r.t)) r = x;
  return r;
};

export type Step = { t: number; kind: string; label: string; checkout?: boolean };

/** What the store looked like just before a step. `video` is what the recording itself shows at that moment. */
export function scenarioAt(scene: Scene, step: Step, spot: Spot | null, video: CartLine[] | null): Scenario {
  const { t } = step;
  // the page's own step is that page; everything else happened on the last page opened before it
  const page = step.kind === "page" ? scene.pages.find((p) => p.t === t) ?? lastBefore(scene.pages, t) : lastBefore(scene.pages, t) ?? scene.pages[0];
  const saved = lastBefore(scene.carts, t);
  const items = saved ? saved.items : video ?? [];
  const tried = lastBefore(scene.codes, t);
  const clicked = step.kind === "click" || step.kind === "rage" || step.kind === "dead" ? scene.clicks.find((c) => c.t === t)
    // adding to the cart, searching or an error follows a click by a moment: point at that click
    : step.kind === "page" || step.checkout ? undefined : (() => { const c = lastBefore(scene.clicks, t + 1); return c && page && c.t >= page.t && t - c.t < 5000 ? c : undefined; })();
  return {
    path: step.checkout ? "/checkout" : storePath(page?.url ?? "/"),
    items, codes: tried && (!saved || tried.t > saved.t) ? [tried.code] : saved?.codes ?? [],
    cart: items.length ? (saved ? "saved" : "video") : saved || video ? "empty" : "unknown",
    w: spot?.w ?? 0, h: spot?.h ?? 0, y: step.kind === "page" ? 0 : Math.max(0, Math.round(spot?.y ?? 0)),
    click: clicked?.sel || clicked?.y != null ? { sel: clicked.sel, y: clicked.y } : null,
    label: step.label.slice(0, 120),
  };
}

/** The link that sets the scenario up on the store. */
export function replayLink(s: Scenario): string {
  const spec = { v: 1, path: s.path, items: s.items, codes: s.codes, w: s.w, h: s.h, y: s.y, click: s.click ?? undefined, label: s.label, cart: s.cart };
  const bytes = new TextEncoder().encode(JSON.stringify(spec));
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  const packed = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  // Checkout and special pages don't run the store's own scripts, so those start from the cart page.
  const start = /^\/(checkout|account|challenge)/.test(s.path) ? "/cart" : s.path;
  return `${STORE}${start}#sa_replay=${packed}`;
}

// ---- what the recording shows at a moment

type RecEvent = { type: number; timestamp: number; data?: unknown };
type Node = { id: number; tagName?: string; textContent?: string; attributes?: P; childNodes?: Node[]; parent?: number };

/** Screen size, scroll position and cart lines on the recorded page at a moment. Null when no page was recorded there. */
export function recordedAt(events: RecEvent[], at: number): { spot: Spot; items: CartLine[] | null } | null {
  let from = -1;
  for (let i = 0; i < events.length && events[i].timestamp < at; i++) if (events[i].type === 2) from = i;
  if (from < 0) return null;
  const spot: Spot = { w: 0, h: 0, y: 0 };
  for (let i = from; i >= 0; i--) if (events[i].type === 4) { const d = events[i].data as { width?: number; height?: number }; spot.w = d.width ?? 0; spot.h = d.height ?? 0; break; }
  const nodes = new Map<number, Node>(), kids = new Map<number, number[]>();
  const put = (n: Node, parent: number | null, next: number | null) => {
    nodes.set(n.id, { ...n, attributes: { ...(n.attributes ?? {}) }, childNodes: undefined, parent: parent ?? undefined });
    if (parent != null) {
      const list = kids.get(parent) ?? [], at0 = next == null ? -1 : list.indexOf(next);
      if (at0 < 0) list.push(n.id); else list.splice(at0, 0, n.id);
      kids.set(parent, list);
    }
    for (const c of n.childNodes ?? []) put(c, n.id, null);
  };
  const drop = (id: number) => {
    const n = nodes.get(id); if (!n) return;
    if (n.parent != null) kids.set(n.parent, (kids.get(n.parent) ?? []).filter((x) => x !== id));
    const all = [id];
    while (all.length) { const x = all.pop()!; all.push(...(kids.get(x) ?? [])); kids.delete(x); nodes.delete(x); }
  };
  const full = events[from].data as { node?: Node; initialOffset?: { top?: number } };
  if (!full?.node) return null;
  put(full.node, null, null);
  const docId = full.node.id;
  spot.y = full.initialOffset?.top ?? 0;
  for (let i = from + 1; i < events.length && events[i].timestamp < at; i++) {
    const e = events[i], d = (e.data ?? {}) as { source?: number; id?: number; y?: number; width?: number; height?: number } & Record<string, unknown>;
    if (e.type === 4) break; // the next page
    if (e.type !== 3) continue;
    if (d.source === 3 && d.id === docId) spot.y = d.y ?? spot.y;
    else if (d.source === 4) { spot.w = d.width ?? spot.w; spot.h = d.height ?? spot.h; }
    else if (d.source === 0) {
      for (const r of (d.removes ?? []) as { id: number }[]) drop(r.id);
      // rrweb may list a node before the parent or sibling it hangs on: go round until nothing more fits
      let todo = ((d.adds ?? []) as { parentId: number; nextId: number | null; node: Node }[]).slice();
      for (let last = false; todo.length; ) {
        const wait: typeof todo = [];
        for (const a of todo) {
          if (!nodes.has(a.parentId) || (!last && a.nextId != null && !nodes.has(a.nextId))) { wait.push(a); continue; }
          if (nodes.has(a.node.id)) drop(a.node.id);
          put(a.node, a.parentId, a.nextId);
        }
        if (wait.length === todo.length) { if (last) break; last = true; } else last = false;
        todo = wait;
      }
      for (const x of (d.texts ?? []) as { id: number; value: string | null }[]) { const n = nodes.get(x.id); if (n) n.textContent = x.value ?? ""; }
      for (const x of (d.attributes ?? []) as { id: number; attributes: P }[]) { const n = nodes.get(x.id); if (n) Object.assign(n.attributes!, x.attributes); }
    }
  }
  return { spot, items: linesOnPage(nodes, kids) };
}

/** The store's cart (drawer or cart page) as drawn: each line's quantity sits between buttons that carry its key
 *  ("<variant>:<hash>"). Null when the page has no cart on it at all. */
function linesOnPage(nodes: Map<number, Node>, kids: Map<number, number[]>): CartLine[] | null {
  const textOf = (id: number): string => (nodes.get(id)?.textContent ?? "") + (kids.get(id) ?? []).map(textOf).join("");
  const found = new Map<string, CartLine>();
  let hasCart = false;
  for (const n of nodes.values()) {
    if (n.attributes?.id === "sv27-cart-body" || n.attributes?.["data-sv-cart-page"] != null) hasCart = true;
    if (n.tagName !== "output" || n.parent == null) continue;
    const key = (kids.get(n.parent) ?? []).map((k) => nodes.get(k)?.attributes?.["data-sv-key"]).find((k): k is string => typeof k === "string");
    const v = /^(\d{5,20}):/.exec(key ?? "")?.[1], q = Math.round(Number(textOf(n.id).trim()));
    if (key && v && q > 0 && q < 1000) { hasCart = true; found.set(key, { v, q }); }
  }
  return hasCart ? [...found.values()] : null;
}
