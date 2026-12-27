// TEST DATA ONLY: walks shoppers through cleared cookies on a local database, through the real collector, and checks who
// is recognized, who is left alone, and what happens when they later say who they are (lib/signal-match.ts).
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) { console.error("Refusing: this is for a local test database."); process.exit(1); }
// 73.x = home lines named by the provider, everything else a phone carrier. No real lookups.
dns.reverse = async (ip: string) => [ip.startsWith("73.") ? `c-${ip.replace(/\./g, "-")}.hsd1.ny.comcast.net` : `x.sub-${ip.replace(/\./g, "-")}.myvzw.com`];
syncBuiltinESMExports();

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";
const run = Date.now().toString(36);
const email = (s: string) => createHash("sha256").update(`${s}-${run}@example.com`).digest("hex");

async function main() {
  const { prisma } = await import("../src/lib/db");
  const { ingest } = await import("../src/lib/collector");
  const { CERTAIN } = await import("../src/lib/signal-match");
  const id = (v: string) => `match-${run}-${v}`;
  let n = 0;
  type Opt = { network?: string; movedIp?: null; ip: string; url?: string; sh?: number; country?: string; mk?: boolean; still?: boolean; ua?: string; product?: string };
  /** A visit as the pixel sends it: the page first, then the first touch. */
  const visit = async (v: string, o: Opt) => {
    const s = `${id(v)}-s${++n}`, url = o.url ?? "https://syruvia.com/", meta = { ua: o.ua ?? IPHONE, ip: o.ip, country: o.country ?? "US", network: o.network };
    const b = { v: id(v), s, sw: 402, tz: "America/New_York", lang: "en-US", mk: o.mk ?? true };
    await ingest({ ...b, e: [{ t: "session_start", ts: Date.now(), url, ref: null, p: { wd: 0, sw: 402, sh: o.sh ?? 874, hc: 4 } }, { t: "page_view", ts: Date.now(), url }, ...(o.product ? [{ t: "product_viewed", ts: Date.now(), url: o.product, p: {} }] : [])] } as never, meta);
    if (!o.still) await ingest({ ...b, e: [{ t: "moved", ts: Date.now(), url, p: { by: "touchstart" } }] } as never, o.movedIp === null ? { ...meta, ip: null } : meta);
    if (o.movedIp === null) await ingest({ ...b, e: [{ t: "scroll", ts: Date.now(), url, p: {} }] } as never, meta);
    await new Promise((r) => setTimeout(r, 5));
    return { say: (e: string) => ingest({ ...b, e: [{ t: "identify", ts: Date.now(), url, p: { emailHash: email(e) } }] } as never, meta) };
  };
  const look = (v: string) => prisma.visitor.findUniqueOrThrow({ where: { id: id(v) } });
  const certain = async (v: string) => (await prisma.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT ${CERTAIN} ok FROM "Visitor" v WHERE v.id = ${id(v)}`))[0].ok;
  let bad = 0;
  const check = (what: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
  const block = 1 + (Date.now() % 250); // fresh addresses every run
  let host = 0;
  const home = () => `73.9.${block}.${++host}`, phone = () => `174.9.${block}.${++host}`;

  let ip = home();
  await visit("a1", { ip }); const a2v = await visit("a2", { ip });
  let [x, y] = [await look("a1"), await look("a2")];
  check("home internet, same phone, cookies cleared: recognized", !!y.personId && y.personId === x.personId && y.matchState === "likely" && y.matchOf === x.id);
  check("a likely match is not certain on either browser", !(await certain("a1")) && !(await certain("a2")));
  await a2v.say("anna");
  [x, y] = [await look("a1"), await look("a2")];
  check("one of them gives an email: still likely, only that browser is certain", y.matchState === "likely" && x.personId === y.personId && (await certain("a2")) && !(await certain("a1")));

  ip = home();
  const b1 = await visit("b1", { ip }); await b1.say("bob"); const b2 = await visit("b2", { ip }); 
  check("a known shopper is found again", (await look("b2")).personId === (await look("b1")).personId && !(await certain("b2")) && (await certain("b1")));
  await b2.say("bob");
  check("the same email later confirms it", (await look("b2")).matchState === "confirmed" && (await certain("b2")));

  ip = home();
  const d1 = await visit("d1", { ip }); await d1.say("dan"); const d2 = await visit("d2", { ip }); await d2.say("dora");
  [x, y] = [await look("d1"), await look("d2")];
  check("a different email later takes it apart", y.matchState === "wrong" && !!y.personId && x.personId !== y.personId);

  ip = home();
  await visit("e1", { ip }); await visit("e2", { ip }); await visit("e1", { ip });
  [x, y] = [await look("e1"), await look("e2")];
  check("the earlier browser comes back: taken apart", y.matchState === "undone" && y.personId === null);

  const testOf = async (v: string) => (await prisma.webSession.findFirst({ where: { visitorId: id(v) }, orderBy: { startedAt: "desc" }, select: { matchTest: true } }))?.matchTest;
  ip = home();
  await visit("t1", { ip }); await visit("t1", { ip });
  check("accuracy test: a returning browser would have been found", (await testOf("t1")) === "right");
  const other = home(); await visit("t2", { ip: other }); await visit("t1", { ip: other });
  check("accuracy test: picking somebody else counts as wrong", (await testOf("t1")) === "wrong" && (await look("t1")).personId === null);

  ip = home();
  await visit("f1", { ip }); await visit("f2", { ip }); await visit("f3", { ip });
  check("cleared twice: all three are one shopper", (await look("f3")).personId === (await look("f1")).personId && !!(await look("f3")).personId);

  ip = home();
  await visit("g1", { ip }); await visit("g2", { ip, sh: 956 });
  check("another phone in the same home is left alone", (await look("g2")).personId === null);
  const g = home(); await visit("g3", { ip: g });
  check("the same phone model in another home is left alone", (await look("g3")).personId === null);

  ip = home();
  await visit("u1", { ip, movedIp: null }); await visit("u2", { ip, movedIp: null });
  check("first touch sent without an address, a later message with it: recognized", (await look("u2")).matchOf === id("u1"));

  const six = (n: number) => `2600:1700:${block.toString(16)}:${(++host).toString(16)}:0:0:0:${n}`.toLowerCase();
  ip = six(1);
  await visit("w1", { ip, network: "AT&T Enterprises, LLC" }); await visit("w2", { ip: ip.replace(/:1$/, ":9"), network: "AT&T Enterprises, LLC" });
  check("IPv6 at home, another address of the same network: recognized", (await look("w2")).matchOf === id("w1"));
  ip = six(1);
  await visit("x1", { ip, network: "Fastly, Inc." }); await visit("x2", { ip, network: "Fastly, Inc." });
  check("IPv6 of a relay many people share: left alone", (await look("x2")).personId === null);
  ip = home(); await visit("t3", { ip }); await prisma.visitorNet.deleteMany({ where: { visitorId: id("t3") } }); await visit("t3", { ip });
  check("accuracy test: nothing is counted when no earlier address was noted", !(await testOf("t3")));

  ip = phone();
  await visit("h1", { ip }); await visit("h2", { ip });
  check("phone carrier address alone: left alone", (await look("h2")).personId === null);
  const click = `https://syruvia.com/?fbclid=click${run}xyz`; ip = phone();
  await visit("i1", { ip, url: click }); await visit("i2", { ip, url: click });
  check("phone carrier address and the same ad click: recognized", (await look("i2")).matchState === "likely");

  ip = home();
  await visit("j1", { ip, country: "DE" }); await visit("j2", { ip, country: "DE" });
  check("visitors in Europe are left out", (await look("j2")).personId === null && (await look("j2")).deviceKey === null);
  ip = home();
  await visit("k1", { ip, mk: false }); await visit("k2", { ip, mk: false });
  check("visitors who refused marketing are left out", (await look("k2")).personId === null && (await look("k2")).deviceKey === null);
  ip = home();
  await visit("l1", { ip, still: true }); await visit("l2", { ip });
  check("a page load with no person behind it is never matched to", (await look("l2")).personId === null);
  ip = home();
  for (let i = 0; i < 8; i++) await visit(`m${i}`, { ip, sh: 900 + i });
  await visit("m0b", { ip, sh: 900 });
  check("a crowded connection matches nobody", (await look("m0b")).personId === null);
  ip = home();
  await visit("n1", { ip }); await visit("n2", { ip });
  // Klaviyo: likely visits go only when their kind has proved itself, and only one step from the browser that gave the email
  const { visitsToSend } = await import("../src/lib/integrations/klaviyo-visits");
  const shut = { right: 0, wrong: 0, open: false }, open = { right: 50, wrong: 0, open: true };
  const kl = home(), v1 = await visit("v1", { ip: kl }); await v1.say("vera"); await visit("v2", { ip: kl }); await visit("v3", { ip: kl });
  await prisma.klaviyoProfile.create({ data: { id: `match-${run}`, emailHash: email("vera"), updatedAt: new Date() } });
  await prisma.webSession.updateMany({ where: { visitorId: { in: [id("v1"), id("v2"), id("v3")] } }, data: { endedAt: new Date(Date.now() - 3_600_000) } });
  const sends = async (cleared: typeof open) => (await visitsToSend({ cleared, app: shut, email: shut }, 24, 1000)).filter((r) => r.profileId === `match-${run}`);
  const before = await sends(shut), after = await sends(open);
  check("Klaviyo gets only certain visits until the matching has proved itself", before.length === 1 && before[0].id.startsWith(id("v1")) && !before[0].likely);
  check("then likely ones too, marked, but not through two likely steps", after.length === 2 && after.some((r) => r.id.startsWith(id("v2")) && r.likely));
  await prisma.klaviyoProfile.delete({ where: { id: `match-${run}` } });
  const cust = String(Date.now());
  await prisma.customer.create({ data: { id: cust, emailHash: email("nora") } });
  await prisma.shopifyCheckout.create({ data: { id: cust, visitorId: id("n2"), customerId: cust, createdAt: new Date(), updatedAt: new Date() } });
  await (await import("../src/lib/shopify-checkouts")).nameCheckoutVisitors();
  check("a Shopify checkout names the browser it was opened on, and that one is certain", (await look("n2")).saidEmail === email("nora") && (await certain("n2")) && !(await certain("n1")));
  await visit("s1", { ip: home() });
  await prisma.shopifyCheckout.create({ data: { id: `${cust}1`, visitorId: id("s1"), customerId: `${cust}1`, createdAt: new Date(), updatedAt: new Date() } });
  const { customerEmails } = await import("../src/lib/customer-emails");
  await (await import("../src/lib/shopify-checkouts")).nameCheckoutVisitors((ids) => customerEmails(ids, async (x) => x.map((i) => ({ id: i, email: i === `${cust}1` ? `sam-${run}@example.com` : null }))));
  check("so does one by a customer who never bought", (await look("s1")).saidEmail === email("sam"));
  await prisma.shopifyCheckout.delete({ where: { id: `${cust}1` } });
  await prisma.shopifyCheckout.delete({ where: { id: cust } }); await prisma.customer.delete({ where: { id: cust } });
  const FB = IPHONE.replace(/Version.*/, "Mobile/15E148 [FBAN/FBIOS;FBAV/540.0.0.1;FBDV/iPhone17,1;FBSN/iOS]");
  const item = `https://syruvia.com/products/item-${run}`;
  ip = home();
  await visit("o1", { ip, ua: FB, product: item }); const o2 = await visit("o2", { ip, product: item });
  check("Facebook's browser, then Safari on the same phone and product: recognized", (await look("o2")).matchOf === id("o1") && (await look("o2")).matchVia === "app" && !(await certain("o2")));
  await visit("o1", { ip, ua: FB });
  check("going back to Facebook does not undo it", (await look("o2")).matchState === "likely");
  await o2.say("olga");
  ip = home();
  await visit("p1", { ip, ua: FB, product: item }); await visit("p2", { ip });
  check("Facebook and Safari with nothing in common: left alone", (await look("p2")).personId === null);

  const { nameEmailClicks } = await import("../src/lib/shopify-email-clicks");
  const act = String(Date.now()), mail = (n: string) => `https://syruvia.com/?utm_source=shopify_email&utm_medium=email&se_activity_id=${act}&syclid=${run}${n}`;
  const cust2 = String(Date.now() + 1);
  const emails = async (ids: string[]) => new Map(ids.map((i) => [i, email("quinn")] as const)); // not a buyer: only Shopify knows them
  const old = new Date(Date.now() - 20 * 60_000), q = await visit("q1", { ip: home(), url: mail("q") });
  await prisma.event.updateMany({ where: { visitorId: id("q1") }, data: { ts: old, receivedAt: old } });
  // first the test on known shoppers (20 of them), then names
  const known = Array.from({ length: 20 }, (_, i) => ({ id: `match-${run}-known${i}-s`, visitorId: id("a1"), startedAt: old, endedAt: old, channel: "email", emailClick: "right" }));
  await nameEmailClicks(async () => [cust2], emails);
  check("a Shopify email click names nobody before the test is passed", (await look("q1")).personId === null);
  await prisma.webSession.createMany({ data: known });
  // Shopify answers one question a run: several fit the wide look, the narrow one has to wait its turn
  const { SlowDown } = await import("../src/lib/integrations/shopify");
  let left = 1;
  const oneARun = async (_: string, from: number, to: number) => { if (!left--) throw new SlowDown("Shopify: rate limited"); return to - from > 30_000 ? [cust2, "123456"] : [cust2]; };
  await nameEmailClicks(oneARun, async (ids) => new Map(ids.filter((i) => i === cust2).map((i) => [i, email("quinn")] as const)));
  left = 1;
  await nameEmailClicks(oneARun, async (ids) => new Map(ids.filter((i) => i === cust2).map((i) => [i, email("quinn")] as const)));
  check("then it names the one customer who clicked, as likely", (await look("q1")).matchVia === "email" && (await look("q1")).matchState === "likely" && !(await certain("q1")));
  await q.say("quinn");
  check("and their email later confirms it", (await look("q1")).matchState === "confirmed" && (await certain("q1")));

  // a known shopper whose email went to their second account, and one whose email somebody else opened
  const twin = String(Date.now() + 2), own = String(Date.now() + 3), acts = [`${act}7`, `${act}8`];
  for (const [i, v] of ["twinA", "twinB"].entries()) {
    const t = await visit(v, { ip: home(), url: mail(v).replace(act, acts[i]) }); await t.say(v);
    await prisma.event.updateMany({ where: { visitorId: id(v) }, data: { ts: old, receivedAt: old } });
    await prisma.customer.create({ data: { id: `${own}${i}`, emailHash: email(v) } });
  }
  await prisma.webSession.updateMany({ where: { visitorId: id("twinA") }, data: { emailClick: "wrong" } }); // scored before second accounts were looked at
  const acc = (i: string, first: string) => ({ id: i, first, last: "Test", phone: null, zip: "10952" });
  for (let k = 0; k < 12; k++) await nameEmailClicks(async () => [twin], async (ids) => new Map(ids.map((i) => [i, email("twin")] as const)), async (ids) => ids.map((i) => acc(i, i === `${own}1` ? "Tom" : "Ann")));
const status = async (v: string) => (await prisma.webSession.findFirstOrThrow({ where: { visitorId: id(v) } })).emailClick;
  check("a click by the same person's second account counts as right", (await status("twinA")) === "right");
  check("a click by somebody else in the home does not", (await status("twinB")) === "other");
  await prisma.customer.deleteMany({ where: { id: { in: [`${own}0`, `${own}1`] } } });

  await ingest({ v: id("r1"), s: `${id("r1")}-s`, sw: 402, tz: "America/New_York", lang: "en-US", mk: true, e: [{ t: "session_start", ts: Date.now(), url: "https://syruvia.com/", ref: null, p: {} }] } as never, { ua: IPHONE, ip: null, country: "US", city: "Monsey", region: "New York", network: "Example ISP" });
  const r1 = await prisma.webSession.findFirstOrThrow({ where: { visitorId: id("r1") } });
  check("the town and provider are saved with the visit", r1.city === "Monsey" && r1.region === "New York" && r1.network === "Example ISP");
  check("no address is stored as written", !(await prisma.visitorNet.findMany({ select: { netKey: true } })).some((r) => /[.:]/.test(r.netKey)));

  // leave nothing behind for the page checks that follow
  const mine = { startsWith: `match-${run}-` };
  const people = (await prisma.visitor.findMany({ where: { id: mine, personId: { not: null } }, select: { personId: true } })).map((v) => v.personId!);
  await prisma.event.deleteMany({ where: { visitorId: mine } }); await prisma.touchpoint.deleteMany({ where: { visitorId: mine } });
  await prisma.webSession.deleteMany({ where: { visitorId: mine } }); await prisma.visitorNet.deleteMany({ where: { visitorId: mine } });
  await prisma.visitor.deleteMany({ where: { id: mine } }); await prisma.identityKey.deleteMany({ where: { personId: { in: people } } }); await prisma.person.deleteMany({ where: { id: { in: people } } });
  await prisma.$disconnect();
  if (bad) { console.error(`${bad} checks failed`); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
