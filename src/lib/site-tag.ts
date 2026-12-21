// Is the store's tracking working: our tracking line on the live theme (checked every 10 minutes by the live
// "site-tag" task) and the event volume against a usual hour. Both feed the hourly data checks (Data quality).
import { prisma } from "./db";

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
  // Only events of visits not marked as bots: bots are most of the traffic (85% on 12-20) and come in
  // waves, so counting them could hide a drop in real shoppers' tracking or raise a false alarm.
  const human = (a: Date, b: Date) => prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int n FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
    WHERE e.ts >= ${a} AND e.ts < ${b} AND NOT s."isBot"`.then((r) => r[0]?.n ?? 0);
  const counts = await Promise.all(windows.map(([a, b]) => human(a, b)));
  const last20 = await human(new Date(t - 20 * 60_000), now);
  const prior = counts.slice(1).sort((a, b) => a - b);
  return { lastHour: counts[0], last20, usual: prior[Math.floor(prior.length / 2)] ?? 0 };
}

/** Tracking is broken: well under a third of the usual volume for this hour, or nothing at all for 20 minutes. */
export function trackingDropped(v: { lastHour: number; last20: number; usual: number }): boolean {
  if (v.usual < 200) return false; // a quiet hour (night): too few events to judge
  return v.lastHour < v.usual * 0.3 || v.last20 === 0;
}
