// Loud warnings shown at the top of every page when the data can't be trusted right now:
// the store's tracking has dropped sharply, the live site no longer has our tracking line,
// or the hourly data checks are failing or haven't run. Each is checked from our own database
// (cheap) and cached for a minute, so pages don't slow down.
import { prisma } from "./db";
import type { CheckRun } from "./verify";

export type DataAlert = { level: "bad" | "warn"; text: string; href: string };
export type SiteTagCheck = { ok: boolean | null; at: string; detail: string; since?: string | null };

const SITE = "https://syruvia.com/";
/** Our loader line (storefront/theme-loader.html) or the older direct tag. */
const TAG = /\/sv\/l\.js|t\.syruvia\.com\/p\.js/;

/**
 * Opens the live store's home page like a shopper and looks for our tracking line, then confirms the script it
 * loads answers. Stored in Setting "site_tag_check". ok = null when the page couldn't be read (no alarm for that).
 */
export async function checkSiteTag(): Promise<SiteTagCheck> {
  const prev = (await prisma.setting.findUnique({ where: { key: "site_tag_check" } }))?.value as SiteTagCheck | undefined;
  const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
  let r: SiteTagCheck;
  try {
    const res = await fetch(SITE, { headers: { "user-agent": ua, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(15_000), cache: "no-store" });
    const html = await res.text();
    if (!res.ok || !/shopify/i.test(html)) r = { ok: null, at: new Date().toISOString(), detail: `the store's page could not be read (status ${res.status})` };
    else if (!TAG.test(html)) r = { ok: false, at: new Date().toISOString(), detail: "the live theme on syruvia.com does not have our tracking line" };
    else {
      const js = await fetch(new URL("/sv/l.js", SITE), { headers: { "user-agent": ua }, signal: AbortSignal.timeout(15_000), cache: "no-store" }).catch(() => null);
      const body = js?.ok ? await js.text() : "";
      r = js?.ok && body.length > 50
        ? { ok: true, at: new Date().toISOString(), detail: "tracking line found on the live theme, and the script it loads answers" }
        : { ok: false, at: new Date().toISOString(), detail: `the tracking line is on the theme, but syruvia.com/sv/l.js does not answer (status ${js?.status ?? "no answer"})` };
    }
  } catch (e) {
    r = { ok: null, at: new Date().toISOString(), detail: `the store's page could not be read (${(e as Error).message.slice(0, 80)})` };
  }
  // Remember when it first went wrong, so the warning can say since when.
  r.since = r.ok === false ? (prev?.ok === false ? prev.since ?? prev.at : r.at) : null;
  await prisma.setting.upsert({ where: { key: "site_tag_check" }, create: { key: "site_tag_check", value: r as object }, update: { value: r as object } });
  return r;
}

/** Store tracking in the last hour against the same hour on each of the last 7 days (median). */
export async function trackingVolume(now = new Date()): Promise<{ lastHour: number; last20: number; usual: number }> {
  const t = now.getTime(), H = 3600_000, D = 86_400_000;
  const windows = Array.from({ length: 8 }, (_, i) => [new Date(t - i * D - H), new Date(t - i * D)] as const);
  const counts = await Promise.all(windows.map(([a, b]) => prisma.event.count({ where: { ts: { gte: a, lt: b } } })));
  const last20 = await prisma.event.count({ where: { ts: { gte: new Date(t - 20 * 60_000), lt: now } } });
  const prior = counts.slice(1).sort((a, b) => a - b);
  return { lastHour: counts[0], last20, usual: prior[Math.floor(prior.length / 2)] ?? 0 };
}

/** Tracking is broken: well under a third of the usual volume for this hour, or nothing at all for 20 minutes. */
export function trackingDropped(v: { lastHour: number; last20: number; usual: number }): boolean {
  if (v.usual < 200) return false; // a quiet hour (night): too few events to judge
  return v.lastHour < v.usual * 0.3 || v.last20 === 0;
}

const fmtTime = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Areas where a small difference can be the platform's own late corrections (a few impressions, cents of spend):
// those warn only when the gap is more than noise.
const PLATFORM_AREA = /^(Meta|Klaviyo|Google|TikTok)/;

/** Checks in the last run that point at a real problem. */
export function failingChecks(run: CheckRun) {
  return run.checks.filter((c) => {
    if (c.ok) return false;
    if (!PLATFORM_AREA.test(c.area)) return true;
    const gap = Math.abs(c.ours - c.theirs);
    return c.unit === "money" ? gap > Math.max(1, Math.abs(c.theirs) * 0.005) : gap > Math.max(5, Math.abs(c.theirs) * 0.005);
  });
}

async function build(): Promise<DataAlert[]> {
  const out: DataAlert[] = [];
  const [tagRow, checksRow, vol] = await Promise.all([
    prisma.setting.findUnique({ where: { key: "site_tag_check" } }),
    prisma.setting.findUnique({ where: { key: "data_checks" } }),
    trackingVolume().catch(() => null),
  ]);
  const tag = tagRow?.value as SiteTagCheck | undefined;
  if (tag?.ok === false && Date.now() - new Date(tag.at).getTime() < 3 * 3600_000) {
    out.push({ level: "bad", href: "/tracking", text: `Tracking is off on the store: ${tag.detail} (since ${fmtTime(tag.since ?? tag.at)}). Visits, recordings and matching orders to visitors stop until it is put back.` });
  }
  if (vol && trackingDropped(vol)) {
    out.push({ level: "bad", href: "/health", text: `Tracking has dropped: ${vol.lastHour.toLocaleString("en-US")} events from the store in the last hour, against about ${vol.usual.toLocaleString("en-US")} at this hour on a usual day. Website numbers for this time will be too low.` });
  }
  const run = checksRow?.value as CheckRun | undefined;
  if (run) {
    const age = Date.now() - new Date(run.ranAt).getTime();
    const bad = failingChecks(run), errs = Object.keys(run.errors ?? {});
    if (age > 3 * 3600_000) out.push({ level: "warn", href: "/health", text: `The hourly data checks last ran ${Math.round(age / 3600_000)} hours ago.` });
    if (bad.length) {
      const areas = [...new Set(bad.map((c) => c.area))];
      out.push({ level: "warn", href: "/health", text: `The last data check found ${bad.length} figure${bad.length === 1 ? "" : "s"} that ${bad.length === 1 ? "doesn't" : "don't"} match: ${areas.slice(0, 3).join("; ")}${areas.length > 3 ? ` and ${areas.length - 3} more` : ""}.` });
    }
    if (errs.length) out.push({ level: "warn", href: "/health", text: `The last data check couldn't check: ${errs.join(", ")}.` });
  }
  return out;
}

let memo: { at: number; v: Promise<DataAlert[]> } | null = null;
/** The warnings for the top of every page (cached for a minute). Never throws. */
export function dataAlerts(): Promise<DataAlert[]> {
  if (!memo || Date.now() - memo.at > 60_000) memo = { at: Date.now(), v: build().catch(() => []) };
  return memo.v;
}
