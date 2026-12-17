// Working out what one Google visitor searched. Pure functions (no database), so they can be tested.
// Google never puts the search in the link a shopper clicks, so each source gives a different
// strength of answer:
//  - Google Analytics: Google joins the search to the ad click itself; we find the same visit by its
//    minute, landing page, device and country. One match = exact.
//  - Google Ads: the click's gclid gives its ad group, keyword and device; the search terms report
//    lists the searches that got clicks there that day. Only one search there = exact.
//  - Search Console (free Google visits): searches that brought clicks to the landing page that day
//    on that device. Only one search = exact; otherwise the likely ones.

export type Term = { q: string; clicks: number };
export type Found = { exact: boolean; terms: Term[]; hidden: number };

const byClicks = (a: Term, b: Term) => b.clicks - a.clicks || a.q.localeCompare(b.q);

/** Add up the same search seen on more than one row (Google can list a search once per match type). */
export function merge(rows: Term[]): Term[] {
  const m = new Map<string, number>();
  for (const r of rows) if (r.q && r.clicks > 0) m.set(r.q, (m.get(r.q) ?? 0) + r.clicks);
  return [...m].map(([q, clicks]) => ({ q, clicks })).sort(byClicks);
}

/**
 * The searches in one "spot" (same day, ad group or campaign, keyword, device) against how many clicks
 * that spot really had. exact only when a single search covers every click there, so a search Google
 * keeps private (it hides rare ones) can't be the real one.
 */
export function fromSpot(named: Term[], totalClicks: number | null): Found | null {
  const terms = merge(named);
  const sum = terms.reduce((a, t) => a + t.clicks, 0);
  const hidden = totalClicks == null ? 0 : Math.max(0, totalClicks - sum);
  if (!terms.length) return totalClicks ? { exact: false, terms: [], hidden } : null;
  return { exact: terms.length === 1 && totalClicks != null && hidden === 0, terms: terms.slice(0, 5), hidden };
}

// ── Google Ads: click (by gclid) → search terms ──

export type AdClick = { date: string; campaignId: string; adGroupId: string | null; keyword: string | null; device: string | null };
export type AdTermRow = { date: string; level: string; campaignId: string; adGroupId: string; keyword: string; device: string; term: string; clicks: number };

/**
 * The searches that fit one ad click, most specific first: keyword in the ad group (search ads),
 * then the ad group (Shopping), then the campaign (Performance Max). Each on the click's device when
 * Google gave devices, else for all devices. clicks = every click Google recorded that day (click_view),
 * to tell how many clicks Google left unnamed.
 */
export function matchAdClick(c: AdClick, rows: AdTermRow[], clicks: AdClick[]): Found | null {
  const day = rows.filter((r) => r.date === c.date && r.campaignId === c.campaignId);
  const dayClicks = clicks.filter((k) => k.date === c.date && k.campaignId === c.campaignId);
  const levels: { level: string; fits: (r: AdTermRow) => boolean; same: (k: AdClick) => boolean }[] = [];
  if (c.adGroupId && c.keyword) levels.push({ level: "keyword", fits: (r) => r.adGroupId === c.adGroupId && r.keyword.toLowerCase() === c.keyword!.toLowerCase(), same: (k) => k.adGroupId === c.adGroupId && (k.keyword ?? "").toLowerCase() === c.keyword!.toLowerCase() });
  if (c.adGroupId) levels.push({ level: "adgroup", fits: (r) => r.adGroupId === c.adGroupId, same: (k) => k.adGroupId === c.adGroupId });
  levels.push({ level: "pmax", fits: () => true, same: () => true });
  for (const L of levels) {
    const at = day.filter((r) => r.level === L.level && L.fits(r));
    if (!at.length) continue;
    const withDevice = at.some((r) => r.device);
    const rowsHere = withDevice && c.device ? at.filter((r) => r.device === c.device) : at;
    const total = dayClicks.filter((k) => L.same(k) && (!withDevice || !c.device || k.device === c.device)).length;
    const f = fromSpot(rowsHere.map((r) => ({ q: r.term, clicks: r.clicks })), total || null);
    if (f) return f;
  }
  return null;
}

// ── Google Analytics: our visit ↔ GA's session (minute, landing page, device, country) ──

export type GaRow = { at: number; page: string; device: string; country: string; query: string; sessions: number };
export type VisitKey = { id: string; at: number; page: string; device: string; country: string };

export const GA_WINDOW_MS = 2 * 60_000;
export const normPath = (p: string | null | undefined) => {
  let s = (p ?? "/").split(/[?#]/)[0] || "/";
  try { s = decodeURI(s); } catch { /* keep as is */ }
  s = s.toLowerCase().replace(/\/+$/, "");
  return s || "/";
};

/**
 * Pair our ad visits with Google Analytics' sessions that carry a search. Closest minute first, each
 * GA session used once. A visit whose nearest equally-close GA sessions disagree gets all of them as
 * likely searches.
 */
export function matchGa(visits: VisitKey[], rows: GaRow[]): Map<string, Found> {
  const out = new Map<string, Found>();
  const left = rows.map((r) => ({ ...r, page: normPath(r.page), left: r.sessions }));
  const pairs: { v: VisitKey; i: number; d: number }[] = [];
  for (const v of visits) {
    const page = normPath(v.page);
    left.forEach((r, i) => {
      const d = Math.abs(r.at - v.at);
      if (d <= GA_WINDOW_MS && r.page === page && r.device === v.device && (!r.country || !v.country || r.country === v.country)) pairs.push({ v, i, d });
    });
  }
  pairs.sort((a, b) => a.d - b.d);
  const done = new Set<string>();
  for (const p of pairs) {
    if (done.has(p.v.id) || left[p.i].left <= 0) continue;
    // every GA session as close as this one that is still free: one search among them = exact
    const ties = pairs.filter((q) => q.v.id === p.v.id && q.d === p.d && left[q.i].left > 0).map((q) => left[q.i]);
    const terms = merge(ties.map((r) => ({ q: r.query, clicks: r.sessions })));
    left[p.i].left--;
    done.add(p.v.id);
    out.set(p.v.id, { exact: terms.length === 1, terms, hidden: 0 });
  }
  return out;
}

// ── Search Console: free Google visits ──

export type GscRow = { date: string; page: string; device: string; query: string; clicks: number };

/** Searches that brought clicks to this page that day on this device (query "" = the page's total). */
export function matchGsc(v: { date: string; page: string; device: string }, rows: GscRow[]): Found | null {
  const page = normPath(v.page);
  const here = rows.filter((r) => r.date === v.date && normPath(r.page) === page);
  if (!here.length) return null;
  const dev = here.filter((r) => r.device === v.device);
  const use = dev.length ? dev : here;
  const total = use.filter((r) => r.query === "").reduce((a, r) => a + r.clicks, 0);
  return fromSpot(use.filter((r) => r.query !== "").map((r) => ({ q: r.query, clicks: r.clicks })), total || null);
}

/** Short words for a list row: searched “x” / likely searched “x” +2 / keyword “x”. Null when there is nothing to say. */
export function searchShort(v: { exact?: boolean | null; terms?: Term[] | null; keyword?: string | null } | null | undefined): string | null {
  if (!v) return null;
  const terms = v.terms ?? [];
  const top = terms[0]?.q;
  if (top) return v.exact ? `searched “${top}”` : `likely searched “${top}”${terms.length > 1 ? ` or ${terms.length - 1} other${terms.length > 2 ? "s" : ""}` : ""}`;
  if (v.keyword) return `ad keyword “${v.keyword}”`;
  return null;
}
