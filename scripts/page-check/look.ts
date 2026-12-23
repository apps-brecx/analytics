// The look check: opens every page in a real browser, computer and phone size, opens its menus and windows, and measures
// what is drawn. It fails when a button, dropdown or text box isn't the one shared size and shape, when a page's name
// sits at a different height from the other pages, or when a phone page scrolls sideways.
//   BASE=http://localhost:3000 npx tsx scripts/page-check/look.ts [/page ...]
// The standard is written down in globals.css under "Buttons, dropdowns and text boxes".
// CHROME=<path> uses that browser instead of the installed Chrome. SHOTS=<folder> also saves a picture of every page.
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { prisma } from "../../src/lib/db";
import { LOOK_VIEWER, ids, pages } from "./addresses";

const BASE = (process.env.BASE || "http://localhost:3000").replace(/\/$/, "");
const SHOTS = process.env.SHOTS;
// On phones the same controls are taller, so a thumb hits them, and text boxes use 16px or iPhones zoom the page (phone.css).
const SIZE = { computer: { HEIGHT: 30, CORNER: 6, TEXT: 13, BOX: 13 }, phone: { HEIGHT: 36, CORNER: 6, TEXT: 13, BOX: 16 } };

type Found = { what: string; why: string };

/** Everything clickable on screen that is drawn as a box, and how it differs from the standard. Runs inside the page. */
function measure({ HEIGHT, CORNER, TEXT, BOX }: { HEIGHT: number; CORNER: number; TEXT: number; BOX: number }): Found[] {
  // Things that are boxes but not buttons, each with its own one shape.
  const NOT_A_BUTTON = [
    ".ask-launch", // the round question button
    "[role=menu] *", "[role=listbox] *", "[role=option]", "[role=menuitem]", "[role=grid] *", ".ui-pop li *", // rows inside an open menu or calendar
    "table.data thead *", "svg *", ".bx-seg", ".bx-col", ".lv-split *", // column headings, chart parts
    ".hb-tools *", "textarea", "[role=switch]", // the small handles on a block while Home is being edited, long text, on/off switches
  ].join(",");
  const out: Found[] = [];
  const see = (c: string) => c !== "transparent" && !/rgba\(.*, 0\)$/.test(c);
  for (const e of document.querySelectorAll<HTMLElement>("button, a, select, summary, [role=button], input, .btn, .input, .seg, .ui-icon-btn")) {
    if (e.matches(NOT_A_BUTTON) || e.closest(".sb, .pn, .pn-sheet")) continue;
    if (e instanceof HTMLInputElement && /^(checkbox|radio|range|hidden|file|color)$/.test(e.type)) continue;
    const b = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (b.width < 2 || b.height < 2 || s.visibility === "hidden" || +s.opacity === 0) continue;
    const sides = [s.borderTopWidth, s.borderLeftWidth, s.borderRightWidth, s.borderBottomWidth].filter((w) => parseFloat(w) > 0).length;
    const box = (sides === 4 && see(s.borderTopColor)) || (see(s.backgroundColor) && s.backgroundColor !== getComputedStyle(e.parentElement!).backgroundColor);
    const shared = e.matches(".btn, .input, .seg, .ui-icon-btn");
    if (!box && !shared) continue;
    const inSeg = !!e.parentElement?.closest(".seg");
    if (!shared && b.height > 44) continue; // a whole card or row you can click
    const want = inSeg ? HEIGHT - 6 : HEIGHT, text = e.matches("input.input") ? BOX : TEXT, why: string[] = [];
    if (Math.abs(b.height - want) > 0.6) why.push(`${Math.round(b.height * 10) / 10}px high, not ${want}`);
    if (!inSeg && Math.abs(parseFloat(s.borderTopLeftRadius) - CORNER) > 0.1) why.push(`corners ${s.borderTopLeftRadius}, not ${CORNER}px`);
    if (!e.matches(".seg") && (e.textContent?.trim() || e.matches("input, select")) && parseFloat(s.fontSize) !== text) why.push(`text ${s.fontSize}, not ${text}px`);
    if (why.length) out.push({ what: `${e.tagName.toLowerCase()}.${(e.getAttribute("class") || "").trim().split(/\s+/).slice(0, 4).join(".")} "${(e.innerText || e.getAttribute("aria-label") || e.getAttribute("placeholder") || "").trim().replace(/\s+/g, " ").slice(0, 40)}"`, why: why.join("; ") });
  }
  return out;
}

const OPENERS = "main [aria-haspopup]:not(:disabled), header [aria-haspopup]:not(:disabled), main button[aria-expanded=false]:not(:disabled), main button:text-is(\"Customize\")";

async function open(page: Page, url: string) {
  const r = await page.goto(BASE + url, { waitUntil: "load", timeout: 60_000 });
  if (r && r.status() >= 400) throw new Error(`answered ${r.status()}`);
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {}); // Live now never goes quiet
}

async function main() {
  const recs = await ids(), only = process.argv.slice(2);
  const urls = only.length ? only : [
    ...pages().map((p) => { const d = p.match(/^\/(.+\[[^\]]+\])$/); return d ? (recs[d[1]] ? p.replace(/\[[^\]]+\]/, recs[d[1]][0]) : null) : p; }).filter((u): u is string => !!u),
    `/reports/${recs["reports/[id]"][0]}?edit=1`, `/reports/cards/${recs["reports/cards/[id]"][0]}?edit=1`, "/reports?tab=templates",
  ];
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
  const bad = new Map<string, Set<string>>(), tops = new Map<string, number>();
  const add = (msg: string, where: string) => bad.set(msg, (bad.get(msg) ?? new Set()).add(where));
  const jobs = urls.flatMap((url) => [{ url, phone: false }, { url, phone: true }]);
  let opened = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    const ctx = await Promise.all([{ width: 1440, height: 900 }, { width: 390, height: 844 }].map((viewport) => browser.newContext({ viewport, reducedMotion: "reduce" })));
    // tsx wraps named functions in __name(); the browser needs one too.
    for (const c of ctx) await c.addInitScript("globalThis.__name = (f) => f");
    for (const c of ctx) await c.addCookies([{ name: "sa_viewer", value: LOOK_VIEWER, url: BASE }]);
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const where = `${j.url}${j.phone ? " (phone)" : ""}`, page = await ctx[+j.phone].newPage();
      page.setDefaultTimeout(4_000);
      const look = async (at: string) => { for (const f of await page.evaluate(measure, SIZE[j.phone ? "phone" : "computer"])) add(`${f.what}: ${f.why}`, at); };
      try {
        await open(page, j.url);
        if (await page.locator("[data-page-error]").count()) throw new Error("the page shows its error message");
        await look(where);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${where.replace(/[^a-z0-9]+/gi, "_")}.png` });
        if (j.phone) {
          const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (over > 1) add(`the page scrolls sideways by ${over}px`, where);
        } else {
          const top = await page.evaluate(() => { window.scrollTo(0, 0); const h = document.querySelector(".app-main .page-head h1.page"); return h ? Math.round(h.getBoundingClientRect().top) : null; });
          if (top !== null) tops.set(where, top);
          // Open each menu or window once and measure what's inside.
          const n = Math.min(await page.locator(OPENERS).count(), 14);
          for (let i = 0; i < n; i++) {
            const b = page.locator(OPENERS).nth(i);
            const name = await b.evaluate((e) => (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 30)).catch(() => "");
            if (!(await b.click({ timeout: 1_500 }).then(() => true, () => false))) continue;
            await page.waitForTimeout(120);
            await look(`${where} > ${name}`);
            opened++;
            await page.keyboard.press("Escape");
          }
          if (j.url === "/") { await open(page, "/"); await page.locator(".ask-launch").click(); await page.waitForTimeout(300); await look("the question window"); }
        }
      } catch (e) { add(`couldn't be opened: ${(e as Error).message.split("\n")[0]}`, where); }
      await page.close();
    }
  }));
  await browser.close();
  await prisma.$disconnect();
  const usual = [...tops.values()].sort((a, b) => a - b)[Math.floor(tops.size / 2)];
  for (const [where, top] of tops) if (Math.abs(top - usual) > 1) add(`the page's name sits at ${top}px, other pages at ${usual}px`, where);
  for (const [msg, at] of bad) console.log(`FAIL ${msg}\n       on ${[...at].slice(0, 4).join(", ")}${at.size > 4 ? ` and ${at.size - 4} more` : ""}`);
  console.log(`${urls.length} pages looked at on computer and phone, ${opened} menus and windows opened; ${bad.size} things out of line`);
  if (bad.size) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
