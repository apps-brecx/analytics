// TEST DATA ONLY: sends visits through the real collector on a local database and checks that each counted visit has
// its source in attribution (lib/touchpoints.ts), that bots don't, and that a missed one is added and its order credited again.
import { prisma } from "../src/lib/db";
import { ingest } from "../src/lib/collector";
import { fillTouchpoints } from "../src/lib/touchpoints";
import { attributeOrders } from "../src/lib/jobs/attribution";

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) { console.error("Refusing: this is for a local test database."); process.exit(1); }
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";
const run = Date.now().toString(36);
const url = "https://syruvia.com/products/x?utm_source=facebook&utm_medium=paid&utm_campaign=120200000000000001&utm_id=120200000000000003&adset_id=120200000000000002&fbclid=";

async function main() {
  let bad = 0;
  const check = (what: string, ok: boolean, got?: unknown) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`, ok ? "" : JSON.stringify(got)); if (!ok) bad++; };
  const send = (v: string, s: string, e: object[], ua = IPHONE) => ingest({ v: `src-${run}-${v}`, s: `src-${run}-${s}`, mk: true, e } as never, { ua, country: "US", ip: null });
  // Each visit starts 5 seconds after the one before, and the first movement comes a second after the landing, as with real
  // shoppers: stamped with the same moment, either could sort first.
  let at0 = Date.now() - 60_000;
  const start = (click: string, proofNow = false) => { at0 += 5000; return [{ t: "session_start", ts: at0, url: url + click, ref: "https://l.facebook.com/", p: { wd: 0 } }, { t: "page_view", ts: at0, url: url + click }, ...(proofNow ? [{ t: "moved", ts: at0 + 1000, url }] : [])]; };
  const moved = () => [{ t: "moved", ts: at0 + 1000, url: "https://syruvia.com/", p: {} }];
  const tps = (s: string) => prisma.touchpoint.findMany({ where: { sessionId: `src-${run}-${s}` } });

  await send("a", "a1", start("click-a"));
  check("no source before a person shows up", (await tps("a1")).length === 0);
  await Promise.all([send("a", "a1", moved()), send("a", "a1", moved())]);
  const a = await tps("a1");
  check("the first touch brings the source, once, with campaign, ad set and ad", a.length === 1 && a[0].channel === "meta_paid" && !!a[0].campaignId && a[0].adsetId === "120200000000000002" && a[0].adId === "120200000000000003", a);
  check("the visitor's first channel is kept", (await prisma.visitor.findUnique({ where: { id: `src-${run}-a` } }))?.firstChannel === "meta_paid");
  await send("b", "b1", start("click-b", true));
  check("proof in the first message works too", (await tps("b1")).length === 1);
  await send("a", "a2", start("click-a", true));
  check("the same ad click in a later visit is not a second click", (await tps("a2")).length === 0);
  await send("c", "c1", start("click-c"));
  await send("d", "d1", [...start("click-d"), ...moved()], "Lightpanda/1.0");
  check("a page load without a person, and a bot, bring none", (await tps("c1")).length + (await tps("d1")).length === 0);

  // A missed one: found, added, and the order credited to the ad.
  const orderId = `src${run}`;
  const at = new Date(Date.now() - 5 * 60_000);
  await prisma.webSession.update({ where: { id: `src-${run}-b1` }, data: { startedAt: new Date(at.getTime() - 60_000) } });
  await prisma.touchpoint.deleteMany({ where: { sessionId: `src-${run}-b1` } });
  await prisma.order.create({ data: { id: orderId, name: "#src", createdAt: at, processedAt: at, channelKey: "online_store", channelName: "Online Store", customerId: null, grossSales: 10, discounts: 0, returns: 0, netSales: 10, shippingCharged: 0, taxes: 0, totalSales: 10, units: 1, isFirstOrder: true, visitorId: `src-${run}-b` } as never });
  await attributeOrders([orderId]);
  const credit = async () => (await prisma.attributionCredit.findFirst({ where: { orderId, model: "last_click", window: 30 } }))?.channel;
  const before = await credit();
  const r = await fillTouchpoints({ onOrders: attributeOrders });
  check("a missed source is added and its order credited again", before === "direct" && (await credit()) === "meta_paid" && r.orders >= 1, { before, after: await credit(), r });
  const again = await fillTouchpoints();
  check("nothing left to add the second time", again.added === 0, again);
  await prisma.attributionCredit.deleteMany({ where: { orderId } });
  await prisma.order.delete({ where: { id: orderId } });
  await prisma.$disconnect();
  if (bad) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
