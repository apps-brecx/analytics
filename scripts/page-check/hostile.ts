// TEST DATA ONLY: adds the kind of awkward data real shoppers, Shopify and ad platforms send, so the page check
// (crawl.ts) can prove no page breaks on it. Run after scripts/seed-demo.ts, on a local database, never production.
// Every case here is something that broke a page or lost data before, or the same kind of thing.
import { prisma } from "../../src/lib/db";
import { ingest } from "../../src/lib/collector";
import { TEMPLATES } from "../../src/lib/reports/templates";
import { LOOK_CARD, LOOK_LINK, LOOK_REPORT, LOOK_VIEWER } from "./addresses";

if (/render\.com|onrender|amazonaws/.test(process.env.DATABASE_URL ?? "")) { console.error("Refusing: this is for a local test database."); process.exit(1); }

/** Campaign names, page addresses and referrers as shoppers' links really carry them. */
const LINKS: { url: string; ref: string | null }[] = [
  { url: "https://syruvia.com/?utm_source=klaviyo&utm_medium=email&utm_campaign=Finish+Your+Order+%26+Save+30%", ref: null }, // 2026-12-16 Live now outage
  { url: "https://syruvia.com/collections/100%-natural?utm_campaign=50%%20off", ref: "android-app://com.google.android.gm/" },
  { url: "https://syruvia.com/products/%E0%A4%A?utm_campaign=%E0%A4%A", ref: "not a url" },
  { url: "https://syruvia.com/?utm_campaign=Save%0030&utm_source=x%00y", ref: "https://l.facebook.com/\u0000" },
  { url: "https://syruvia.com/pages/%F0%9F%8E%81-gifts?utm_campaign=%F0%9F%8E%81%20Gift%20%F0", ref: "x\ud800y" },
  { url: "https://syruvia.com/?fbclid=" + "a".repeat(900) + "&utm_campaign=" + "very long ".repeat(80), ref: null },
  { url: "https://syruvia.com/search?q=%25%25%25", ref: "https://www.google.com/search?q=100%" },
  { url: "/relative/path?utm_campaign=x", ref: "" },
];

async function main() {
  const now = Date.now();
  let i = 0;
  for (const l of LINKS) {
    i++;
    // The first run keeps fixed ids (the crawl opens them); later runs add fresh visits so Live now (last 30 minutes) has them.
    const run = (await prisma.webSession.count({ where: { id: `hostilesession${i}` } })) ? `-${now.toString(36)}` : "";
    const v = `hostilevisitor${i}`, s = `hostilesession${i}${run}`;
    await ingest({ v, s, e: [
      { t: "session_start", ts: now - 60_000, url: l.url, ref: l.ref },
      { t: "page_view", ts: now - 59_000, url: l.url, ref: l.ref },
      { t: "page_view", ts: now - 30_000, url: l.url.replace("?", "/%?"), p: { title: "Gift \ud83c set %", q: "a\u0000b" } },
      { t: "add_to_cart", ts: now - 20_000, url: l.url, p: { value: "12.5%", product: "%E0%A4%A" } },
      { t: "checkout_completed", ts: now - 10_000, url: "https://checkout.syruvia.com/thank-you", p: { orderId: `99900000${i}`, value: i === 1 ? 1e15 : "abc" } },
    ] } as never, { ua: i % 2 ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1" : "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0" });
  }

  // Orders: odd visit records and landing pages, as Shopify has sent them.
  const orders = await prisma.order.findMany({ take: 12, orderBy: { processedAt: "desc" }, select: { id: true } });
  const visits: unknown[] = [
    { first: { at: "garbage", url: "/?utm_campaign=Save%2030%", ref: "%%%", utm: { campaign: "50% off" } }, last: null },
    { first: null, last: null },
    { first: { at: new Date(now - 86_400_000).toISOString(), url: null, ref: null, utm: null }, last: { at: null, url: "%E0%A4%A", ref: "android-app://x", utm: { source: "%" } } },
    "not an object", [], {}, { first: "x", last: 5 }, null,
  ];
  for (let k = 0; k < orders.length; k++) {
    await prisma.order.update({ where: { id: orders[k].id }, data: {
      visits: visits[k % visits.length] === null ? undefined : (visits[k % visits.length] as object),
      landingSite: ["/?utm_campaign=Finish+Your+Order+%26+Save+30%", "%E0%A4%A", "not a url", "/collections/100%-natural", ""][k % 5],
      referringSite: ["%", "android-app://com.google.android.gm/", "https://l.facebook.com/l.php?u=%E0", null][k % 4],
      discountCodes: k % 3 ? ["SAVE30%", "🎁GIFT"] : [],
    } });
  }
  // Products and customers with names that need care.
  const p = await prisma.product.findFirst();
  if (p) await prisma.product.create({ data: { id: "hostile-product-1", title: "100% Pure 🍁 Maple %E0%A4%A", handle: "100%-pure-maple", productType: null, vendor: null, status: "ACTIVE" } }).catch(() => {});
  const c = await prisma.customer.findMany({ take: 3 });
  for (const x of c) await prisma.customer.update({ where: { id: x.id }, data: { firstName: "Zoë 🎄", lastName: "O'Brien %20 <b>" } });
  // A full report, a saved card and a share link, so the Reports screens are opened with something in them.
  const blocks = TEMPLATES[0].blocks(), ownerId = `b_${LOOK_VIEWER}`;
  const report = { ownerId, name: "Weekly sales review", team: "edit", linkToken: LOOK_LINK, blocks };
  await prisma.report.upsert({ where: { id: LOOK_REPORT }, create: { id: LOOK_REPORT, ...report }, update: report });
  const card = { ownerId, name: "Net sales by sales channel", block: blocks.find((b) => b.kind === "chart" && b.w > 6)! };
  await prisma.savedCard.upsert({ where: { id: LOOK_CARD }, create: { id: LOOK_CARD, ...card }, update: card });
  await prisma.savedList.upsert({ where: { id: "pagechecklist1" }, create: { id: "pagechecklist1", ownerId, name: "Orders to check", kind: "order", shared: true, items: { create: orders.slice(0, 5).map((o) => ({ refId: o.id })) } }, update: { ownerId } });
  console.log(`hostile data added: ${LINKS.length} visits, ${orders.length} orders, ${c.length} customers`);
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
