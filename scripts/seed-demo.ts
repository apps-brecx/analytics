// DEMO DATA ONLY: fills an empty local database with realistic fake data so
// every page can be built and checked before the real connections exist.
// Sets Setting demo_data=true; the app shows a banner while it is set.
// Refuses to run if real Shopify orders exist.  Usage: npx tsx scripts/seed-demo.ts
import { prisma } from "../src/lib/db";
import { addDayKey, startOfDayUtc, todayKey } from "../src/lib/tz";
import { classifyLanding } from "../src/lib/channels";

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(a: T[], w?: number[]) => {
  if (!w) return a[Math.floor(rnd() * a.length)];
  const s = w.reduce((x, y) => x + y, 0); let r = rnd() * s;
  for (let i = 0; i < a.length; i++) { r -= w[i]; if (r <= 0) return a[i]; }
  return a[a.length - 1];
};
const id = () => Math.floor(rnd() * 1e15).toString(36) + Math.floor(rnd() * 1e9).toString(36);

const CHANNELS: [string, string, number, number][] = [ // key, name, weight, aov
  ["online_store", "Online Store", 47, 35], ["faire_sell_wholesale", "Faire: Sell Wholesale", 4, 129], ["marketplace_connect", "Marketplace Connect", 23, 18],
  ["shop", "Shop", 7, 29], ["facebook_and_instagram", "Facebook & Instagram", 6, 26], ["temu", "Temu", 6, 18],
  ["meta_ai_and_muse", "Meta AI and Muse", 1, 25], ["etsy_integration_ced", "Etsy Integration - CED", 0.5, 17], ["draft_orders", "Draft Orders", 5, 0],
];
const EXCLUDED = new Set(["faire_sell_wholesale", "marketplace_connect", "temu", "etsy_integration_ced", "draft_orders"]);
const PRODUCTS = [
  ["SY-Reg-Custom-6-Pack", "Choose your custom bundle", 31.18, 9.1], ["SY-SF-Custom-6-Pack", "Choose your custom bundle Sugar Free", 31.18, 9.4],
  ["SY-Reg-Custom-3-Pack", "Choose your custom bundle 3", 19.19, 4.6], ["SY-SF-Custom-3-Pack", "Sugar Free bundle 3", 19.19, 4.8],
  ["F-SY-Mix-5505/06/08/15", "Sugar Free Coffeehouse Set", 15.99, 5.2], ["SY-Pump-3", "Syrup Pump 3 Pack", 4.78, 0.9],
  ["SY-5599", "Salted Caramel Syrup 750ml", 9.99, 2.1], ["SY-5514", "Vanilla Syrup 750ml", 9.99, 2.0], ["SY-NEW-GIFT", "Holiday Gift Set (no cost yet)", 24.99, 0],
] as const;

const LANDINGS: [string, string | null, number][] = [
  ["https://syruvia.com/products/syruvia-sugar-free-favorites?utm_source=fb&utm_medium=paid_social&utm_campaign=c_meta_1&utm_content=ad1&adset_id=as_m1&ad_id=ad_m1&fbclid=x", "http://m.facebook.com", 18],
  ["https://syruvia.com/products/syruvia-sugar-free-favorites?utm_source=fb&utm_medium=paid_social&utm_campaign=c_meta_1&adset_id=as_m1&ad_id=ad_m2&fbclid=x", "http://m.facebook.com", 8],
  ["https://syruvia.com/collections/all?utm_source=fb&utm_medium=paid_social&utm_campaign=c_meta_2&adset_id=as_m2&ad_id=ad_m3&fbclid=x", "http://m.facebook.com", 6],
  ["https://syruvia.com/pages/custom-pack?utm_source=google&utm_medium=shopping&utm_campaign=c_g_1&utm_content=as_g1&tw_adid=ad_g1&gclid=x", "https://www.google.com/", 12],
  ["https://syruvia.com/?utm_source=google&utm_medium=cpc&utm_campaign=c_g_2&utm_content=as_g2&tw_adid=ad_g2&gclid=x", "https://www.google.com/", 6],
  ["https://syruvia.com/?utm_source=tiktok&utm_medium=paid&utm_campaign=c_t_1&ttclid=x", null, 8],
  ["https://syruvia.com/?utm_source=shopify_email&utm_medium=email&utm_campaign=Ready%20to%20win%3F%20Black%20Friday%20deals%20are%20LIVE_196005789980", null, 6],
  ["https://syruvia.com/?utm_source=shopify_email&utm_medium=email&utm_campaign=Pack%20of%20the%20Week%3A%20Toasted%20Pumpkin%20Pecan_196276453660", null, 4],
  ["https://syruvia.com/?utm_source=klaviyo&utm_medium=email&utm_campaign=Weekly%20newsletter", null, 2],
  ["https://syruvia.com/?utm_source=judgeme&utm_medium=email&utm_campaign=review_request", null, 1],
  ["https://syruvia.com/?utm_source=klaviyo&utm_medium=sms", null, 2],
  ["https://syruvia.com/", "https://www.google.com/", 10],
  ["https://syruvia.com/", null, 12],
  ["https://syruvia.com/?im_ref=x&irpid=4785823&irgwc=1&utm_source=affiliate&utm_medium=impact&utm_campaign=Online+Tracking+Link&gclid=y", null, 4],
  ["https://syruvia.com/?im_ref=x&irpid=7586001&irgwc=1&utm_source=affiliate&utm_medium=impact&utm_campaign=Online+Tracking+Link", null, 2],
  ["https://syruvia.com/?utm_source=sipfluence&utm_medium=affiliate&utm_campaign=KARI", null, 1],
  ["https://syruvia.com/?utm_source=sipfluence&utm_medium=affiliate&utm_campaign=CYANNA", null, 1],
  ["https://syruvia.com/products/vanilla?utm_source=tasterated.com&utm_medium=referral", "https://tasterated.com/", 1],
  ["https://syruvia.com/", "https://burstingball.com/best-syrups", 1],
  ["https://syruvia.com/collections/all", "https://l.instagram.com/", 3],
  ["https://syruvia.com/", "https://www.facebook.com/", 2],
  ["https://syruvia.com/", "https://chatgpt.com/", 1],
];

const FIRST = ["Sarah", "Jessica", "Ashley", "Emily", "Amanda", "Megan", "Rachel", "Lauren", "Nicole", "Brittany", "Chris", "David"];
const LAST = ["Miller", "Johnson", "Garcia", "Brown", "Davis", "Lopez", "Wilson", "Moore", "Taylor", "Clark"];

async function main() {
  const real = await prisma.order.count({ where: { NOT: { tags: { has: "demo" } } } });
  if (real > 0) throw new Error("Real orders exist; refusing to seed demo data.");
  await prisma.$transaction([prisma.attributionCredit.deleteMany(), prisma.surveyResponse.deleteMany(), prisma.touchpoint.deleteMany(), prisma.event.deleteMany(), prisma.webSession.deleteMany(), prisma.visitor.deleteMany(), prisma.saleLine.deleteMany(), prisma.saleEntry.deleteMany(), prisma.orderLine.deleteMany(), prisma.refund.deleteMany(), prisma.order.deleteMany(), prisma.customer.deleteMany(), prisma.adStatDaily.deleteMany(), prisma.adEntity.deleteMany(), prisma.emailStatDaily.deleteMany(), prisma.unitCost.deleteMany(), prisma.expenseRule.deleteMany()]);
  for (const [key, name] of CHANNELS) await prisma.salesChannel.upsert({ where: { key }, create: { key, name, included: !EXCLUDED.has(key) }, update: { name, included: !EXCLUDED.has(key) } });
  for (const [sku, , , cost] of PRODUCTS) if (cost > 0) {
    await prisma.unitCost.create({ data: { sku: sku.toLowerCase(), effectiveFrom: new Date("2026-01-01"), cost, source: "inventory-hub" } });
    await prisma.unitCost.create({ data: { sku: sku.toLowerCase(), effectiveFrom: new Date("2026-10-01"), cost: Math.round(cost * 1.06 * 100) / 100, source: "inventory-hub" } });
  }
  for (const [i, [sku, title, price]] of PRODUCTS.entries()) {
    await prisma.product.upsert({ where: { id: `p${i}` }, create: { id: `p${i}`, title, handle: sku.toLowerCase(), status: "ACTIVE", productType: "Syrup", variants: { create: { id: `v${i}`, sku, title: "Default", price, inventory: 100 + i * 37 } } }, update: {} });
  }
  // Shopify templates (Website > Pages groups pages that share one): bundles and bottles have their own layouts.
  await prisma.storeTemplate.deleteMany();
  await prisma.storeTemplate.createMany({ data: [
    ...PRODUCTS.map(([sku, title]) => ({ kind: "product", handle: sku.toLowerCase(), title, template: /custom/i.test(sku) ? "custom-pack" : /^SY-55/.test(sku) ? "brand-page" : null })),
    { kind: "collection", handle: "sugar-free", title: "Sugar free", template: "brand" },
  ] });
  await prisma.expenseRule.createMany({ data: [
    { name: "Team payroll", category: "payroll", kind: "fixed_monthly", amount: 1800, startDate: new Date("2026-01-01"), channelKeys: [] },
    { name: "Software", category: "software", kind: "fixed_monthly", amount: 140, startDate: new Date("2026-01-01"), channelKeys: [] },
    { name: "Packaging", category: "packaging", kind: "per_order", amount: 0.45, startDate: new Date("2026-01-01"), channelKeys: [] },
    { name: "PayPal fees", category: "fees", kind: "payment_pct", amount: 3.49, fixedAdd: 0.49, gateway: "paypal", startDate: new Date("2026-01-01"), channelKeys: [] },
    { name: "Shipping (no label yet)", category: "shipping", kind: "shipping_per_order", amount: 5.6, startDate: new Date("2026-01-01"), channelKeys: [] },
  ] });

  const today = todayKey();
  const DAYS = 120;
  const customers: string[] = [];
  const adsets = [
    ["meta", "c_meta_1", "3 for 9.99 Campaign", "as_m1", "Broad US", "ad_m1", "Bit Cape - 24H left"], ["meta", "c_meta_1", "3 for 9.99 Campaign", "as_m1", "Broad US", "ad_m2", "UGC Pour Video"],
    ["meta", "c_meta_2", "Retargeting", "as_m2", "Viewed 30d", "ad_m3", "Carousel Best Sellers"],
    ["google", "c_g_1", "Shopping - All", "as_g1", "All products", "ad_g1", "Shopping"], ["google", "c_g_2", "Brand Search", "as_g2", "Brand", "ad_g2", "Brand RSA"],
    ["tiktok", "c_t_1", "Spark Ads", "as_t1", "Coffee lovers", "ad_t1", "Creator Latte Hack"],
  ];
  for (const [platform, cid, cname, asid, asname, adid, adname] of adsets) {
    await prisma.adEntity.upsert({ where: { id: `${platform}:campaign:${cid}` }, create: { id: `${platform}:campaign:${cid}`, platform, level: "campaign", externalId: cid, accountId: "demo", name: cname, status: "ACTIVE" }, update: {} });
    await prisma.adEntity.upsert({ where: { id: `${platform}:adset:${asid}` }, create: { id: `${platform}:adset:${asid}`, platform, level: "adset", externalId: asid, accountId: "demo", campaignId: cid, name: asname, status: "ACTIVE" }, update: {} });
    await prisma.adEntity.upsert({ where: { id: `${platform}:ad:${adid}` }, create: { id: `${platform}:ad:${adid}`, platform, level: "ad", externalId: adid, accountId: "demo", campaignId: cid, adsetId: asid, name: adname, status: "ACTIVE", format: adname.includes("Video") || adname.includes("Hack") ? "video" : "image" }, update: {} });
  }
  for (let d = DAYS; d >= 0; d--) {
    const day = addDayKey(today, -d);
    const dayStart = startOfDayUtc(day).getTime();
    const season = 1 + 0.35 * Math.sin((DAYS - d) / 9) + (d < 20 ? 0.3 : 0);
    // ads
    for (const [platform, cid, , asid, , adid] of adsets) {
      const base = platform === "meta" ? 42 : platform === "google" ? 26 : 12; // demo traffic is 1/10 scale
      const spend = Math.round(base / (platform === "meta" ? 3 : 2) * season * (0.8 + rnd() * 0.4) * 100) / 100;
      const imps = Math.round(spend / (platform === "google" ? 0.012 : 0.014) * (0.9 + rnd() * 0.2));
      const clicks = Math.round(imps * (platform === "google" ? 0.035 : 0.011) * (0.8 + rnd() * 0.4));
      const purchases = Math.round(spend / (platform === "tiktok" ? 30 : 17) * (0.7 + rnd() * 0.6));
      await prisma.adStatDaily.create({ data: { platform, date: new Date(day), accountId: "demo", campaignId: cid, adsetId: asid, adId: adid, spend, impressions: imps, clicks, video3s: Math.round(imps * 0.28), platPurchases: purchases, platValue: purchases * 33 } });
    }
    await prisma.emailStatDaily.create({ data: { source: "klaviyo", kind: "campaign", externalId: "weekly", name: "Weekly newsletter", channel: "email", date: new Date(day), recipients: 9000, opens: 3100, clicks: 210, platRevenue: Math.round(90 * season), platOrders: 3 } });
    await prisma.emailStatDaily.create({ data: { source: "klaviyo", kind: "flow", externalId: "abandon", name: "Abandoned cart", channel: "sms", date: new Date(day), recipients: 400, opens: 0, clicks: 60, platRevenue: Math.round(30 * season), platOrders: 1 } });

    // web sessions and online orders
    const sessions = Math.round(1700 * season * (0.9 + rnd() * 0.2) / 10); // scaled 1/10 for speed
    for (let i = 0; i < sessions; i++) {
      const [url, ref] = pick(LANDINGS, LANDINGS.map((l) => l[2]));
      const c = classifyLanding({ url, referrer: ref });
      const visitorId = rnd() < 0.25 && customers.length ? `v-${pick(customers)}` : `v-${id()}`;
      const ts = new Date(dayStart + Math.floor(rnd() * 86_400_000));
      const device = pick(["mobile", "desktop", "tablet"], [72, 25, 3]);
      const p = [0.7, 0.62, 0.30, 0.75, 0.62, 0.8, 0.85, 0.82, 0.9]; // engaged, product, atc, cart, checkout, contact, shipping, payment, purchase (lib/events.ts steps)
      let step = 1; // 1 landed
      for (const q of p) { const mod = device === "mobile" && step === 7 ? 0.8 : 1; if (rnd() < q * mod * (c.channel === "email" ? 1.3 : c.channel === "tiktok_paid" ? 0.6 : 1)) step++; else break; }
      const bot = rnd() < 0.02;
      await prisma.visitor.upsert({ where: { id: visitorId }, create: { id: visitorId, firstSeen: ts, lastSeen: ts, firstChannel: c.channel }, update: { lastSeen: ts } });
      const sid = `s-${id()}`;
      const pv = Math.max(1, Math.round(step * 1.4 + rnd() * 2));
      let orderId: string | null = null;
      if (step >= 10 && !bot) {
        orderId = `9${Math.floor(rnd() * 1e12)}`;
      }
      await prisma.webSession.create({ data: { id: sid, visitorId, startedAt: ts, endedAt: new Date(ts.getTime() + pv * 40_000), landingPage: new URL(url).pathname, referrer: ref, channel: c.channel, source: c.source, medium: c.medium, campaign: c.campaign, content: c.content, clickIdType: c.clickIdType, clickId: c.clickId, device, browser: pick(["Safari", "Chrome", "Instagram", "Facebook"], [45, 40, 8, 7]), os: device === "desktop" ? "Windows" : "iOS", country: "US", region: pick(["NY", "NJ", "TX", "FL", "CA", "OH"]), pageviews: pv, events: pv * 3, engagedMs: Math.round(pv * 25_000 * rnd()), maxStep: step, isBot: bot, orderId } });
      // pixel events, so product, search and friction reports have something to show
      const evs: { ts: Date; visitorId: string; sessionId: string; type: string; path: string; url?: string; props?: object }[] = [];
      const at = (k: number) => new Date(ts.getTime() + k * 30_000);
      // The pages of the visit in order, each with time on it, how far down it was scrolled and a few clicks (Website > Pages).
      const landing = new URL(url).pathname;
      const pi = Math.floor(rnd() * PRODUCTS.length), sticky = pi === 8 ? 0.35 : 1; // the gift set converts badly
      const prodPath = `/products/${PRODUCTS[pi][0].toLowerCase()}`;
      const trail: string[] = [landing];
      const browse = ["/collections/all", "/collections/sugar-free", "/", "/search", "/pages/build-your-bundle", "/blogs/recipes/iced-caramel-latte"];
      while (trail.length < Math.min(pv, 3) - (step >= 3 ? 1 : 0)) trail.push(pick(browse, [5, 4, 2, 1, 2, 1]));
      if (step >= 3 && !trail.includes(prodPath)) trail.push(prodPath);
      if (step >= 3 && rnd() < 0.3) trail.push(`/products/${PRODUCTS[(pi + 1) % PRODUCTS.length][0].toLowerCase()}`);
      if (step >= 5) trail.push("/cart");
      if (step >= 6) trail.push(`/checkouts/cn/${sid}/en-us`);
      if (step >= 10) trail.push(`/checkouts/cn/${sid}/en-us/thank-you`);
      const CLICKS: Record<string, [string, string][]> = {
        product: [["button.add-to-cart", "Add to cart"], ["button.qty-plus", "+"], ["img.product-media", ""], ["a.review-link", "Reviews"], ["button.variant", "Sugar free"]],
        collection: [["a.card", "Salted Caramel Syrup"], ["button.quick-add", "+ Add"], ["button.filter", "Filter"], ["a.card", "Vanilla Syrup"]],
        home: [["a.hero-cta", "Shop now"], ["a.nav", "Sugar free"], ["button.menu", ""]],
        other: [["a.nav", "Shop"], ["button.menu", ""]],
      };
      let k = 0;
      trail.forEach((path, i) => {
        const ck = path.startsWith("/checkouts/");
        const t0 = at(k);
        evs.push(ck ? { ts: t0, visitorId, sessionId: sid, type: "ck_page", path } : { ts: t0, visitorId, sessionId: sid, type: "page_view", path, url: i === 0 ? url : `https://syruvia.com${path}` });
        if (ck) { k += 2; return; }
        const kind = path.startsWith("/products/") ? "product" : path.startsWith("/collections") ? "collection" : path === "/" ? "home" : "other";
        const engaged = Math.round((kind === "product" ? 32_000 : kind === "collection" ? 41_000 : 15_000) * (0.15 + rnd() * rnd() * 4));
        const scroll = Math.min(100, Math.round((kind === "collection" ? 60 : 30) * (0.3 + rnd() * 1.6)));
        for (let c = 0, nc = Math.floor(rnd() * 3); c < nc; c++) { const [el, text] = pick(CLICKS[kind]); evs.push({ ts: new Date(t0.getTime() + 2000 + c * 1500), visitorId, sessionId: sid, type: "click", path, props: { el, text } }); }
        if (path === prodPath) {
          evs.push({ ts: new Date(t0.getTime() + 500), visitorId, sessionId: sid, type: "product_viewed", path, props: { productId: `p${pi}` } });
          if (step >= 4 && rnd() < sticky) evs.push({ ts: new Date(t0.getTime() + 9000), visitorId, sessionId: sid, type: "add_to_cart", path, props: { productId: `p${pi}` } });
        }
        if (kind === "collection" && step >= 4 && rnd() < 0.15) evs.push({ ts: new Date(t0.getTime() + 7000), visitorId, sessionId: sid, type: "add_to_cart", path, props: { via: "fetch" } });
        for (const m of [25, 50, 75, 100]) if (scroll >= m) evs.push({ ts: new Date(t0.getTime() + 3000), visitorId, sessionId: sid, type: "scroll", path, props: { depth: m } });
        evs.push({ ts: new Date(t0.getTime() + engaged + 500), visitorId, sessionId: sid, type: "page_hidden", path, props: { engagedMs: engaged, scroll } });
        if (rnd() < 0.5) evs.push({ ts: new Date(t0.getTime() + 300), visitorId, sessionId: sid, type: "web_vitals", path, props: { lcp: Math.round((device === "desktop" ? 1100 : 1700) * (0.6 + rnd())), inp: Math.round(120 + rnd() * 250) } });
        k += Math.max(1, Math.ceil(engaged / 30_000));
      });
      if (rnd() < 0.08) evs.push({ ts: at(1), visitorId, sessionId: sid, type: "search_submitted", path: "/search", props: { q: pick(["sugar free", "vanilla", "pump", "caramel", "keto", "gift card", "hazelnut"]), results: pick([0, 3, 8, 12], [2, 3, 3, 2]) } });
      if (step === 7 && device === "mobile" && rnd() < 0.3) evs.push({ ts: at(3), visitorId, sessionId: sid, type: "rage_click", path: "/checkouts/cn", props: { el: "button#continue_button", text: "Continue to shipping" } });
      if (rnd() < 0.04) evs.push({ ts: at(1), visitorId, sessionId: sid, type: "dead_click", path: "/pages/custom-pack", props: { el: "img.bundle-hero" } });
      if (rnd() < 0.02) evs.push({ ts: at(1), visitorId, sessionId: sid, type: "js_error", path: "/pages/custom-pack", props: { msg: "Cannot read properties of undefined (reading 'variants')", src: "bundle-builder.js" } });
      await prisma.event.createMany({ data: evs });
      const touchPlat = c.channel.startsWith("meta") ? "meta" : c.channel.startsWith("google") ? "google" : c.channel.startsWith("tiktok") ? "tiktok" : null;
      await prisma.touchpoint.create({ data: { personKey: visitorId, visitorId, sessionId: sid, ts, channel: c.channel, platform: touchPlat, campaignId: c.campaignId ?? c.campaign, adsetId: new URL(url).searchParams.get("adset_id") ?? (touchPlat === "google" ? c.content : null), adId: new URL(url).searchParams.get("ad_id") ?? new URL(url).searchParams.get("tw_adid") } });
      if (orderId) {
        await makeOrder(orderId, ts, "online_store", "Online Store", visitorId, 35, c.channel === "affiliate" ? [pick(["KARI15", "CYANNA", "SIPFLUENCE20", "IMPACT10"])] : c.channel === "email" && rnd() < 0.5 ? ["BFCM30"] : []);
        if (rnd() < 0.3) { // a third answer the survey; Meta and TikTok views are under-counted by clicks
          const byCh: Record<string, string> = { meta_paid: "Facebook or Instagram", tiktok_paid: "TikTok", google_paid: "Google search", email: "Email or text from us", sms: "Email or text from us", affiliate: "An influencer or creator" };
          const answer = rnd() < 0.25 ? pick(["Facebook or Instagram", "TikTok", "A friend or family member", "Facebook or Instagram"]) : byCh[c.channel] ?? pick(["Facebook or Instagram", "A friend or family member", "Google search", "Other"]);
          await prisma.surveyResponse.create({ data: { orderId, answer, createdAt: ts } });
        }
      }
    }
    // non-web channel orders
    for (const [key, name, w, aov] of CHANNELS) {
      if (key === "online_store") continue;
      const k = Math.round(w / 47 * sessions * 0.048 * (0.7 + rnd() * 0.6));
      for (let i = 0; i < k; i++) await makeOrder(`8${Math.floor(rnd() * 1e12)}`, new Date(dayStart + Math.floor(rnd() * 86_400_000)), key, name, null, aov);
    }
  }
  async function makeOrder(orderId: string, ts: Date, key: string, name: string, visitorId: string | null, aov: number, codes: string[] = []) {
    const repeat = customers.length > 20 && rnd() < 0.28;
    const cust = repeat ? pick(customers) : id();
    if (!repeat) customers.push(cust);
    await prisma.customer.upsert({ where: { id: cust }, create: { id: cust, createdAt: ts, firstName: pick(FIRST), lastName: pick(LAST) }, update: {} });
    const lines: { sku: string; title: string; price: number; qty: number; cost: number }[] = [];
    const nLines = aov === 0 ? 1 : Math.max(1, Math.round(aov / 25 * (0.6 + rnd() * 0.8)));
    for (let i = 0; i < nLines; i++) { const p = pick([...PRODUCTS], [30, 22, 14, 10, 8, 6, 5, 4, 1]); lines.push({ sku: p[0], title: p[1], price: aov === 0 ? 0 : p[2], qty: key === "faire_sell_wholesale" ? 6 : 1, cost: p[3] }); }
    const gross = lines.reduce((a, l) => a + l.price * l.qty, 0);
    const disc = rnd() < 0.3 ? Math.round(gross * 0.15 * 100) / 100 : 0;
    const ret = rnd() < 0.03 ? Math.round(gross * 0.5 * 100) / 100 : 0;
    const ship = gross > 35 || gross === 0 ? 0 : 4.95;
    const net = Math.round((gross - disc - ret) * 100) / 100;
    // Discounts the way Shopify records them: on each line, by name, with what each took off. Some lines carry two at once.
    const pickNo = Number(orderId.slice(-2)) || 0;
    const promos = !disc ? [] : codes.length ? (pickNo % 4 ? [codes[0]] : ["Build a bundle", codes[0]]) : [["Build a bundle", "Holiday 15% off"][pickNo % 2]];
    let left = disc;
    const offs = lines.map((l, i) => { const v = i === lines.length - 1 ? left : Math.round(disc * (l.price * l.qty) / (gross || 1) * 100) / 100; left = Math.round((left - v) * 100) / 100; return v; });
    const parts = (v: number) => (!v ? { promos: [], promoAmounts: [] } : promos.length === 1 ? { promos, promoAmounts: [v] } : { promos, promoAmounts: [Math.round(v * 60) / 100, Math.round((v - Math.round(v * 60) / 100) * 100) / 100] });
    await prisma.order.create({ data: {
      id: orderId, name: `#${orderId.slice(-6)}`, createdAt: ts, processedAt: ts, channelKey: key, channelName: name, sourceName: key === "online_store" ? "web" : key,
      customerId: cust, isFirstOrder: !repeat, customerOrderIndex: repeat ? 2 : 1, grossSales: gross, discounts: disc, returns: ret, netSales: net, shippingCharged: ship, taxes: 0, totalSales: net + ship,
      units: lines.reduce((a, l) => a + l.qty, 0), paymentFees: gross > 0 ? Math.round((net + ship) * 0.029 * 100 + 30) / 100 : null, gateway: "shopify_payments",
      shippingCost: key === "online_store" || key === "shop" ? Math.round((5 + rnd() * 2) * 100) / 100 : null, shippingSource: "veeqo", visitorId, tags: ["demo"], discountCodes: codes, shipPromos: ship === 0 && gross > 0 && pickNo % 5 === 0 ? ["Free shipping over $35"] : [],
      lines: { create: lines.map((l, i) => ({ id: `${orderId}-${i}`, productId: `p${PRODUCTS.findIndex((p) => p[0] === l.sku)}`, sku: l.sku, title: l.title, quantity: l.qty, price: l.price, discount: offs[i], ...parts(offs[i]) })) },
      // The sales ledger the cards read: the order on its day, a return a few days later.
      sales: { create: [
        { id: `${orderId}-o`, happenedAt: ts, kind: "order", gross, discounts: disc, shipping: ship, units: lines.reduce((a, l) => a + l.qty, 0), counted: true },
        ...(ret ? [{ id: `${orderId}-r`, happenedAt: new Date(Math.min(Date.now(), ts.getTime() + 5 * 86_400_000)), kind: "refund", returns: ret }] : []),
      ] },
      saleLines: { create: lines.map((l, i) => ({ id: `${orderId}-s${i}`, lineId: `${orderId}-${i}`, happenedAt: ts, kind: "order", quantity: l.qty, gross: l.price * l.qty, discounts: offs[i] })) },
    } });
  }
  await prisma.setting.upsert({ where: { key: "demo_data" }, create: { key: "demo_data", value: true }, update: { value: true } });
  await prisma.$executeRawUnsafe(`UPDATE "SalesChannel" s SET "orderCount" = (SELECT COUNT(*) FROM "Order" o WHERE o."channelKey" = s.key)`);
  console.log("orders", await prisma.order.count(), "sessions", await prisma.webSession.count());
}
main().then(() => prisma.$disconnect());
