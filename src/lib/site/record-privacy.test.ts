import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { HideTyped, UNRECORDED_PATH_SOURCE, isAccountPath, isUnrecordedPath } from "./record-privacy";

describe("pages that are never recorded", () => {
  it("skips checkout and password-setting pages, including a locale prefix, and keeps account, search, cart and products", () => {
    for (const path of ["/account/reset/1/key", "/account/activate/1/key", "/en/account/reset/1/key", "/checkout", "/checkouts/cn/abc", "/orders", "/fr/orders/123", "/challenge", "/tools", "/12345/checkouts/x"]) {
      expect(isUnrecordedPath(path), path).toBe(true);
    }
    for (const path of ["/account", "/account/login", "/en-us/account/addresses", "/", "/search", "/search?q=vanilla", "/cart", "/products/vanilla-syrup", "/pages/our-story", "/accountant", "/collections/all"]) {
      expect(isUnrecordedPath(path), path).toBe(false);
    }
  });

  it("uses the same pattern in the pixel and the recorder", () => {
    for (const file of ["public/p.js", "public/rec-core.js"]) {
      expect(readFileSync(file, "utf8")).toContain(UNRECORDED_PATH_SOURCE);
    }
    const core = readFileSync("public/rec-core.js", "utf8");
    expect(core).toContain("maskAllInputs: true");
    expect(core).not.toContain("maskAllInputs: false");
    const pixel = readFileSync("public/p.js", "utf8");
    // Search, cart and the checkout button are tracked before the recorder is even considered.
    const gate = pixel.indexOf("var NO_RECORD");
    expect(pixel.indexOf("search_submitted")).toBeLessThan(gate);
    expect(pixel.indexOf("/cart/add")).toBeLessThan(gate);
    expect(pixel.indexOf("checkout_button")).toBeLessThan(gate);
  });
});

type MaskFns = { maskAllInputs: boolean; maskInputFn: (text: string, el: unknown) => string; maskTextFn: (text: string) => string };

function field(o: { tag?: string; type?: string; name?: string; id?: string; role?: string; placeholder?: string; password?: boolean }) {
  return {
    tagName: (o.tag ?? "input").toUpperCase(),
    type: o.type ?? "text",
    name: o.name ?? "",
    id: o.id ?? "",
    getAttribute: (k: string) => (k === "role" ? o.role ?? null : k === "placeholder" ? o.placeholder ?? null : k === "name" ? o.name ?? null : k === "autocomplete" ? null : null),
    hasAttribute: (k: string) => k === "data-rr-is-password" && Boolean(o.password),
  };
}

function loadRecorder(pathname: string): MaskFns | null {
  let opts: MaskFns | null = null;
  const sandbox: Record<string, unknown> = {
    console, Date, URL, Blob, Response,
    fetch: () => Promise.resolve(),
    setTimeout: (fn: () => void) => { fn(); return 1; },
    setInterval: () => 1,
    clearInterval: () => {},
    requestIdleCallback: (fn: () => void) => { fn(); return 1; },
    matchMedia: () => ({ matches: false }),
    innerWidth: 1280,
    innerHeight: 800,
    navigator: { sendBeacon: () => false },
    location: { pathname, href: `https://syruvia.com${pathname}` },
    document: { addEventListener() {}, visibilityState: "visible" },
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.__sa = { sid: () => "abcdefgh12345678", vid: "abcdefgh12345678", origin: "https://t.syruvia.com", page: 1 };
  sandbox.rrwebRecord = { record: (o: MaskFns) => { opts = o; return () => {}; } };
  runInContext(readFileSync("public/rec-core.js", "utf8"), createContext(sandbox));
  return opts;
}

describe("recorder masking", () => {
  const opts = loadRecorder("/products/vanilla-syrup");

  it("shows what shoppers type and see, but never card details, passwords or one-time codes", () => {
    expect(opts).not.toBeNull();
    const mask = opts!.maskInputFn, page = opts!.maskTextFn;
    expect(opts!.maskAllInputs).toBe(true);
    expect(mask("jane@example.com", field({ type: "email", name: "email" }))).toBe("jane@example.com");
    expect(mask("hello there", field({ name: "note" }))).toBe("hello there");
    expect(mask("vanilla syrup", field({ type: "search", name: "q" }))).toBe("vanilla syrup");
    expect(mask("Sugar Free", field({ tag: "select", type: "" }))).toBe("Sugar Free");
    expect(mask("4242424242424242", field({ name: "note" }))).toMatch(/^\*+$/);
    expect(mask("123", field({ name: "cvv" }))).toBe("***");
    expect(mask("secret", field({ type: "password" }))).toBe("******");
    expect(mask("secret", field({ type: "text", password: true }))).toBe("******"); // "show password" pressed
    expect(mask("secret", field({ type: "text", name: "customer[password]" }))).toBe("******");
    expect(mask("482913", field({ name: "otp" }))).toBe("******");
    expect(page("Write to hi@syruvia.com or 555-123-4567")).toBe("Write to hi@syruvia.com or 555-123-4567");
    expect(page("Card 4242 4242 4242 4242")).toBe("Card **** **** **** ****");
  });

  it("starts on account pages, not on checkout or password-setting pages", () => {
    expect(loadRecorder("/account/login")).not.toBeNull();
    expect(loadRecorder("/account/reset/1/key")).toBeNull();
    expect(loadRecorder("/checkouts/cn/abc")).toBeNull();
    expect(loadRecorder("/cart")).not.toBeNull();
  });
});

describe("what leaves the dashboard", () => {
  const input = (id: number, attributes: Record<string, unknown>) => ({ type: 2, id, tagName: "input", attributes, childNodes: [] });
  const page = () => [
    { type: 2, timestamp: 1, data: { node: { type: 0, id: 1, childNodes: [
      input(2, { type: "text", name: "first", value: "Jane" }), input(3, { type: "search", name: "q", value: "vanilla" }),
      { type: 2, id: 4, tagName: "textarea", attributes: {}, childNodes: [{ type: 3, id: 5, textContent: "my note" }] },
      { type: 2, id: 6, tagName: "p", attributes: {}, childNodes: [{ type: 3, id: 7, textContent: "Hi jane@example.com, 555-123-4567" }] },
    ] } } },
    { type: 3, timestamp: 2, data: { source: 5, id: 2, text: "Janet" } },
    { type: 3, timestamp: 3, data: { source: 5, id: 3, text: "vanilla bean" } },
    { type: 3, timestamp: 4, data: { source: 5, id: 99, text: "unknown field" } },
    { type: 3, timestamp: 5, data: { source: 0, adds: [{ parentId: 1, node: input(8, { type: "email", value: "a@b.co" }) }], texts: [{ id: 5, value: "longer note" }, { id: 7, value: "Thanks" }], attributes: [{ id: 2, attributes: { value: "Janette" } }], removes: [] } },
  ];
  it("stars typed text, emails and long numbers, and keeps searches", () => {
    const out = JSON.stringify(new HideTyped().apply(page()));
    for (const w of ["Jane", "my note", "longer", "jane@", "555", "unknown field", "a@b.co"]) expect(out, w).not.toContain(w);
    for (const w of ["vanilla bean", "Thanks", "Hi "]) expect(out, w).toContain(w);
  });
  it("stars every field when the page's first copy is missing", () => {
    const h = new HideTyped();
    h.apply(page()); h.reset();
    expect(JSON.stringify(h.apply([{ type: 3, timestamp: 9, data: { source: 5, id: 3, text: "vanilla" } }]))).not.toContain("vanilla");
  });
  it("knows account pages", () => {
    for (const p of ["/account", "/en/account/addresses", "/account/login?x=1", "/123/account"]) expect(isAccountPath(p), p).toBe(true);
    for (const p of ["/", "/accountant", "/pages/account-help", null]) expect(isAccountPath(p)).toBe(false);
  });
});

type Tracked = { t: string; p?: { q?: string; via?: string } };
type Pixel = { events: Tracked[]; scripts: string[]; recStage: string | undefined; fetch: (url: string, init?: { method?: string; body?: string }) => Promise<{ ok: boolean }>; flush: () => void };

function loadPixel(pathname: string, search = ""): Pixel {
  const events: Tracked[] = [];
  const scripts: string[] = [];
  const later: (() => void)[] = [];
  let cookie = "";
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
  };
  const document = {
    title: "Syruvia",
    referrer: "",
    hidden: false,
    visibilityState: "visible",
    readyState: "complete",
    documentElement: {},
    body: { scrollHeight: 2000 },
    currentScript: { src: "https://t.syruvia.com/p.js" },
    head: { appendChild(el: { tag?: string; src?: string }) { if (el.tag === "script" && el.src) scripts.push(el.src); } },
    createElement(tag: string) {
      return { tag, src: "", rel: "", as: "", href: "", async: false };
    },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    get cookie() { return cookie; },
    set cookie(v: string) { cookie = cookie ? `${cookie}; ${v.split(";")[0]}` : v.split(";")[0]; },
  };
  const sandbox: Record<string, unknown> = {
    console, Date, URL, URLSearchParams, Blob, Response, JSON, Math, Intl, crypto, performance,
    setTimeout: (fn: () => void) => { later.push(fn); return later.length; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestIdleCallback: (fn: () => void) => { fn(); return 1; },
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    XMLHttpRequest: class { open() {} addEventListener() {} },
    innerWidth: 390, innerHeight: 800, scrollY: 0, screen: { width: 390 },
    navigator: { language: "en-US", deviceMemory: 8, sendBeacon: () => false },
    location: { pathname, search, hostname: "syruvia.com", href: `https://syruvia.com${pathname}${search}`, origin: "https://syruvia.com" },
    document, localStorage: storage(), sessionStorage: storage(),
    addEventListener() {}, removeEventListener() {},
    fetch: async (url: string, init?: { body?: string }) => {
      if (init?.body && /\/(api\/collect|\/e)$/.test(String(url).split("?")[0])) {
        try { events.push(...((JSON.parse(init.body) as { e?: Tracked[] }).e ?? [])); } catch { /* not a batch */ }
      }
      return { ok: true, status: 200 };
    },
  };
  sandbox.window = sandbox;
  runInContext(readFileSync("public/p.js", "utf8"), createContext(sandbox));
  for (let i = 0; i < 10 && later.length; i++) for (const fn of later.splice(0)) fn();
  const sa = sandbox.__sa as { flush: () => void; recStage?: string };
  sa.flush();
  return { events, scripts, recStage: sa.recStage, fetch: sandbox.fetch as Pixel["fetch"], flush: () => sa.flush() };
}

describe("storefront pixel", () => {
  it("still tracks search and cart, and loads the recorder on account pages but not on password-setting ones", async () => {
    const search = loadPixel("/search", "?q=vanilla+syrup");
    expect(search.events.map((e) => e.t)).toContain("search_submitted");
    expect(search.events.find((e) => e.t === "search_submitted")?.p?.q).toBe("vanilla syrup");
    expect(search.scripts.some((src) => /rec\.js|\/r\.js/.test(src))).toBe(true);

    const emailSearch = loadPixel("/search", "?q=shopper@example.com");
    expect(emailSearch.events.find((e) => e.t === "search_submitted")?.p?.q).not.toContain("shopper");

    const account = loadPixel("/account/login");
    expect(account.events.map((e) => e.t)).toContain("page_view");
    expect(account.scripts.some((src) => /rec\.js|\/r\.js/.test(src))).toBe(true);
    const reset = loadPixel("/account/reset/1/key");
    expect(reset.recStage).toBeUndefined();
    expect(reset.scripts).toEqual([]);

    const cart = loadPixel("/cart");
    expect(cart.events.map((e) => e.t)).toContain("cart_viewed");

    const product = loadPixel("/products/vanilla-syrup");
    await product.fetch("/cart/add.js", { method: "POST", body: "{}" });
    await new Promise((r) => setTimeout(r, 0));
    product.flush();
    expect(product.events.map((e) => e.t)).toContain("add_to_cart");
    expect(product.events.find((e) => e.t === "add_to_cart")?.p?.via).toBe("fetch");
  });
});

describe("checkout pixel", () => {
  it("keeps what shoppers type and what was filled in for them, but never a card or a gift card number", async () => {
    const subs: Record<string, (e: unknown) => Promise<unknown> | unknown> = {};
    const posts: { e: { t: string; p: Record<string, unknown> }[] }[] = [];
    const sandbox: Record<string, unknown> = {
      console, Date, URL, JSON, Math, TextEncoder, crypto,
      analytics: { subscribe(name: string, fn: (e: unknown) => unknown) { const was = subs[name]; subs[name] = async (e) => { await was?.(e); await fn(e); }; } },
      browser: {
        cookie: { get: async () => null },
        localStorage: { getItem: async () => null },
        sessionStorage: { getItem: async () => null, setItem: async () => {} },
      },
      fetch: async (_url: string, init?: { body?: string }) => { posts.push(JSON.parse(init?.body || "{}")); return { ok: true }; },
    };
    runInContext(readFileSync("public/checkout-pixel.js", "utf8"), createContext(sandbox));
    const checkout = { token: "tok", attributes: [], lineItems: [{ quantity: 1 }], email: "shopper@example.com", totalPrice: { amount: "28.00" } };
    const event = (element: Record<string, unknown>) => ({
      clientId: "client-1",
      context: { document: { location: { href: "https://syruvia.com/checkouts/cn/abc" } } },
      data: { checkout, element },
    });
    const at = { clientId: "client-1", context: { document: { location: { href: "https://syruvia.com/checkouts/cn/abc" } } } };
    const alert = (alert: Record<string, unknown>) => ({ ...at, data: { alert } });
    await subs.checkout_started({ ...at, data: { checkout: { ...checkout, email: null } } });
    await subs.input_changed(event({ id: "contact_email", tagName: "INPUT", type: "email", value: "shopper@example.com" }));
    await subs.input_changed(event({ id: "summary_reductions", tagName: "INPUT", type: "text", value: null }));
    await subs.input_changed(event({ id: "number", name: "number", tagName: "INPUT", type: "text", value: "4242424242424242" }));
    await subs.alert_displayed(alert({ target: "cart.discountCode", value: "WELCOME10", message: "Enter a valid discount code or gift card" }));
    await subs.alert_displayed(alert({ target: "cart.discountCode", value: "h7k2 9fd3 q8w1 zx5c", message: "h7k2 9fd3 q8w1 zx5c isn't valid" }));
    await subs.alert_displayed(alert({ target: "cart.paymentLines[0].card.number", value: "4111", message: "Enter a valid card number" }));
    const shippingAddress = { firstName: "Ann", address1: "12 Main St", city: "Radford", provinceCode: "VA", zip: "24141", countryCode: "US", phone: "+15551234567" };
    await subs.checkout_address_info_submitted({ ...at, data: { checkout: { ...checkout, shippingAddress } } });
    await subs.checkout_completed({ ...at, data: { checkout: { ...checkout, shippingAddress, order: { id: "gid://shopify/Order/99" } } } });
    await new Promise((r) => setTimeout(r, 20));
    const all = posts.flatMap((p) => p.e);
    expect(all.map((e) => e.t)).toEqual(expect.arrayContaining(["checkout_started", "checkout_completed"]));
    const typed = all.filter((e) => e.t === "ck_field" && e.p.act === "change").map((e) => e.p);
    expect(typed.find((p) => p.id === "contact_email")).toMatchObject({ value: "shopper@example.com" });
    expect(typed.find((p) => p.id === "number")).toMatchObject({ hidden: true });
    const alerts = all.filter((e) => e.t === "js_error").map((e) => e.p);
    expect(alerts[0]).toMatchObject({ code: "WELCOME10" });
    expect(alerts[1]).toMatchObject({ hidden: true, msg: "(hidden) isn't valid" });
    expect(alerts[2]).not.toHaveProperty("code");
    // the email was typed, so only the address counts as filled in, and only once
    const filled = all.filter((e) => e.p.act === "filled");
    expect(filled).toHaveLength(1);
    expect(filled[0].p.fields).toEqual({ delivery_first_name: "Ann", delivery_address1: "12 Main St", delivery_city: "Radford", delivery_zone: "VA", delivery_postal_code: "24141", delivery_country_code: "US", delivery_phone: "+15551234567" });
    for (const secret of ["4242424242424242", "4111", "h7k2", "9fd3"]) expect(JSON.stringify(posts)).not.toContain(secret);
  });

  it("reads a used-up code from the cart being checked out, and still reports the refusal when it can't", async () => {
    const run = async (cookie: string | null, discountCodes: unknown, value: string | null = null) => {
      const subs: Record<string, ((e: unknown) => Promise<unknown> | unknown)[]> = {};
      const posts: { e: { t: string; p: Record<string, unknown> }[] }[] = [], asked: string[] = [];
      runInContext(readFileSync("public/checkout-pixel.js", "utf8"), createContext({
        console, Date, URL, JSON, Math, TextEncoder, crypto, setTimeout,
        analytics: { subscribe(name: string, fn: (e: unknown) => unknown) { (subs[name] ??= []).push(fn); } },
        browser: { cookie: { get: async (k: string) => (k === "cart" ? cookie : null) }, localStorage: { getItem: async () => null }, sessionStorage: { getItem: async () => null, setItem: async () => {} } },
        fetch: async (url: string, init?: { body?: string }) => {
          const body = JSON.parse(init?.body || "{}");
          if (!url.includes("graphql")) { posts.push(body); return { ok: true }; }
          asked.push(body.variables.id);
          if (discountCodes === "down") throw new Error("offline");
          return { json: async () => ({ data: { cart: { discountCodes } } }) };
        },
      }));
      const e = { clientId: "c1", context: { document: { location: { href: "https://syruvia.com/checkouts/cn/tok1/en-us?x=1" } } }, data: { alert: { target: "cart.discountCode", value, message: "This discount has reached its usage limit" } } };
      for (const fn of subs.alert_displayed) await fn(e);
      const sent = posts.flatMap((p) => p.e).filter((x) => x.t === "js_error");
      expect(sent).toHaveLength(1);
      return { code: sent[0].p.code, hidden: sent[0].p.hidden, asked };
    };
    const cart = [{ code: "SHIP5", applicable: true }, { code: "RTN123", applicable: false }];
    expect(await run("tok1%3Fkey%3Dabc", cart)).toEqual({ code: "RTN123", hidden: undefined, asked: ["gid://shopify/Cart/tok1?key=abc"] });
    expect(await run("tok1?key=abc", cart, "TYPED1")).toMatchObject({ code: "TYPED1", asked: [] }); // Shopify said it: no need to ask
    expect(await run("other?key=abc", cart)).toMatchObject({ code: undefined, asked: [] }); // "Buy it now": another cart
    expect(await run(null, cart)).toMatchObject({ code: undefined, asked: [] });
    expect(await run("tok1?key=abc", "down")).toMatchObject({ code: undefined });
    expect(await run("tok1?key=abc", [{ code: "A1", applicable: false }, { code: "B2", applicable: false }])).toMatchObject({ code: undefined }); // can't tell which
    expect(await run("tok1?key=abc", [{ code: "h7k29fd3q8w1zx5c", applicable: false }])).toMatchObject({ code: undefined, hidden: true });
  });
});
