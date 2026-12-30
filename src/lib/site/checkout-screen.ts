// The checkout part of a recording. Shopify's checkout can't be video-recorded on our plan (Advanced DOM
// events reach checkout only on Shopify Plus), but the checkout pixel sends every step, field and message.
// The player draws a checkout screen from those, so a visit that goes to checkout plays on to its end
// instead of stopping at the cart.

export type CkSec = "contact" | "delivery" | "shipping" | "payment";
export const CK_SECS: { id: CkSec; name: string }[] = [
  { id: "contact", name: "Contact" }, { id: "delivery", name: "Delivery" }, { id: "shipping", name: "Shipping method" }, { id: "payment", name: "Payment" },
];

/** What one checkout event changes on the drawn screen. */
export type CkInfo = {
  start?: boolean;                // checkout page opened
  sec?: CkSec; field?: string; val?: string; // a field in a section (field: its name, so a later change replaces it)
  done?: CkSec[];                 // sections Shopify says are filled in
  pay?: boolean;                  // tapped Pay now / an express pay button (old messages clear)
  err?: string; errSec?: CkSec | null; // a message Shopify showed
  total?: number | null; ship?: number | null; items?: number | null; codes?: string[];
  buy?: number | null;            // purchased, for this much
  left?: boolean;                 // went back to the store
  fills?: { sec: CkSec; field: string; val: string }[]; // details that were on the form without being typed
};

type P = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// Shopify checkout field ids/names -> section and a readable field name.
const FIELDS: [RegExp, CkSec | "code", string][] = [
  [/reduction|discount|gift.?card|coupon/i, "code", "discount code"],
  [/email/i, "contact", "email"], [/phone/i, "contact", "phone"], [/marketing|newsletter|accepts/i, "contact", "email offers"],
  [/first.?name/i, "delivery", "first name"], [/last.?name/i, "delivery", "last name"], [/company/i, "delivery", "company"],
  [/address1|street/i, "delivery", "address"], [/address2|apartment/i, "delivery", "apartment"], [/city/i, "delivery", "city"],
  [/zone|province|state/i, "delivery", "state"], [/zip|postal/i, "delivery", "ZIP"], [/country/i, "delivery", "country"],
  [/shipping.?(rate|method|line)|delivery.?(strategy|option|method)/i, "shipping", "shipping option"],
  [/billing/i, "payment", "billing"], [/payment|card|cc-|cvv|expir|tip/i, "payment", "payment"],
];
export function ckField(p: P): { sec: CkSec | "code"; name: string } | null {
  const k = `${str(p.id)} ${str(p.name)}`;
  for (const [re, sec, name] of FIELDS) if (re.test(k)) return { sec, name };
  return null;
}
/** Discount codes the store's own 3-pack builder adds by itself (not something the shopper tried). */
export const AUTO_CODE = /^CU5T3PACK/i;
const codesOf = (p: P) => (Array.isArray(p.codes) ? (p.codes as unknown[]).map(String).filter(Boolean) : []);
/** Something a shopper could have typed, not the title of an automatic discount ("$7.99 Unlocked"). */
const typable = (c: string) => /^[\w-]{3,}$/.test(c) && !AUTO_CODE.test(c);
const isCodeAlert = (type: string, p: P) => type === "js_error" && str(p.src) === "checkout_alert" && str(p.target) === "cart.discountCode";
/** The code a refusal is about: sent with it, or named in Shopify's message ("SAVE50 discount code isn't ..."). */
const alertCode = (p: P) => str(p.code) || (/^(\S+) discount code /.exec(str(p.msg))?.[1] ?? "");

/**
 * The one refusal Shopify sends without the code, in any event (tested live 2026-12-30 with a used-up code). The code
 * stays on the cart, but Shopify keeps the cart's key from checkout pixels, so we only learn it when the shopper is
 * back on a store page (the "cart" event's `refused`, public/p.js).
 */
export const USED_UP = /reached its usage limit/i;

export type TypedCode = { code: string; result: "accepted" | "refused" | null; msg: string; hidden: boolean };
/**
 * What a shopper entered in the discount code box at step `i`. Since 2026-12-23 Shopify leaves the typed text out of
 * that step, so the code comes from what Shopify did with it: the message refusing it, or the code turning up on
 * the checkout. Looks no further than the next time the box was used.
 */
export function typedCode(events: { type: string; props: unknown }[], i: number): TypedCode | null {
  const at = (k: number) => (events[k].props ?? {}) as P;
  const isBox = (k: number) => events[k].type === "ck_field" && str(at(k).act) === "change" && ckField(at(k))?.sec === "code";
  if (!isBox(i)) return null;
  const code = str(at(i).value).trim();
  const before = new Set<string>();
  for (let k = 0; k < i; k++) for (const c of codesOf(at(k))) before.add(c.toLowerCase());
  for (let k = i + 1; k < events.length && !isBox(k); k++) {
    const p = at(k);
    if (isCodeAlert(events[k].type, p)) {
      let named = code || alertCode(p);
      if (!named && USED_UP.test(str(p.msg))) for (let j = k + 1; j < events.length && !isBox(j); j++) {
        const left = events[j].type === "cart" && Array.isArray(at(j).refused) ? (at(j).refused as unknown[]).map(str).filter(Boolean) : [];
        if (left.length === 1) { named = left[0]; break; }
      }
      return { code: named, result: "refused", msg: str(p.msg).trim(), hidden: p.hidden === true };
    }
    const got = codesOf(p).find((c) => (code ? c.toLowerCase() === code.toLowerCase() : typable(c) && !before.has(c.toLowerCase())));
    if (got) return { code: code || got, result: "accepted", msg: "", hidden: false };
  }
  return { code, result: null, msg: "", hidden: at(i).hidden === true };
}

const plain = (v: string) => { const s = v.toLowerCase().replace(/[^\p{L}\p{N}@]/gu, ""); return /^\d{10,}$/.test(s) ? s.slice(-10) : s; };
/** Details at step `i` that were on the checkout form without the shopper typing them (autofill, a saved address), each shown once a visit. */
export function filledIn(events: { type: string; props: unknown }[], i: number): { sec: CkSec; field: string; val: string }[] {
  const fieldsOf = (p: P) => (p.act === "filled" && p.fields && typeof p.fields === "object" ? Object.entries(p.fields as P).map(([id, v]) => [id, str(v).trim()] as const).filter(([, v]) => v) : []);
  const seen = new Set<string>();
  events.forEach((e, k) => {
    if (e.type !== "ck_field") return;
    const p = (e.props ?? {}) as P;
    if (p.act === "change") seen.add(`${str(p.id)}|${plain(str(p.value))}`);
    else if (k < i) for (const [id, v] of fieldsOf(p)) seen.add(`${id}|${plain(v)}`);
  });
  if (events[i].type !== "ck_field") return [];
  const out: { sec: CkSec; field: string; val: string }[] = [];
  for (const [id, val] of fieldsOf((events[i].props ?? {}) as P)) {
    const f = ckField({ id });
    if (f && f.sec !== "code" && !seen.has(`${id}|${plain(val)}`)) out.push({ sec: f.sec, field: f.name, val });
  }
  return out;
}

function alertSec(target: string): CkSec | null {
  if (/email|phone|buyerIdentity/i.test(target)) return "contact";
  if (/deliveryAddress|address|zip|zone|city/i.test(target)) return "delivery";
  if (/deliveryLine|shipping|deliveryGroups\[\d+\]\.selected/i.test(target)) return "shipping";
  if (/payment|card/i.test(target)) return "payment";
  return null;
}
const PAY_NAMES: [RegExp, string][] = [[/apple/i, "Apple Pay"], [/google/i, "Google Pay"], [/shop_?pay|shopify_installments/i, "Shop Pay"], [/paypal/i, "PayPal"], [/venmo/i, "Venmo"], [/amazon/i, "Amazon Pay"]];
const payName = (s: string) => (PAY_NAMES.find(([re]) => re.test(s)) ?? [null, ""])[1];

/** The drawn-screen change for one stored event, or null if it changes nothing there. */
export function ckInfo(type: string, p: P): CkInfo | null {
  const codes = Array.isArray(p.codes) ? (p.codes as unknown[]).map(String).filter(Boolean) : undefined;
  const money = { total: num(p.value), ship: num(p.shipping), items: num(p.items), codes };
  switch (type) {
    case "checkout_started": return { start: true, ...money };
    case "checkout_contact_info_submitted": return { done: ["contact"], ...money };
    case "checkout_address_info_submitted": {
      const where = [str(p.province), str(p.country)].filter(Boolean).join(", ");
      return { done: ["delivery"], ...(where ? { sec: "delivery" as const, field: "region", val: where } : {}), ...money };
    }
    case "checkout_shipping_info_submitted": {
      const ship = num(p.shipping);
      const val = [str(p.method), ship == null ? "" : ship === 0 ? "Free" : `$${ship.toFixed(2)}`].filter(Boolean).join(" · ");
      return { done: ["shipping"], ...(val ? { sec: "shipping" as const, field: "method", val } : {}), ...money };
    }
    case "payment_info_submitted": return { sec: "payment", field: "sent", val: "Payment details sent", ...money };
    case "checkout_completed": return { buy: num(p.value), done: ["contact", "delivery", "shipping", "payment"], ...money };
    case "ck_field": {
      if (str(p.act) !== "change") return null; // details filled in without typing: filledIn()
      const f = ckField(p);
      if (p.hidden) return { sec: "payment", field: "card", val: "Card details typed (never recorded)" };
      if (!f) return null;
      if (f.sec === "code") return str(p.value) ? { codes: [str(p.value)] } : null;
      const v = str(p.value).trim();
      if (f.sec === "payment" && /radio|select/i.test(`${str(p.type)} ${str(p.tag)}`)) return { sec: "payment", field: "method", val: `${payName(v) || v.replace(/_/g, " ") || "A payment option"} selected` };
      if (/email offers/.test(f.name)) return null;
      return { sec: f.sec, field: f.name, val: v ? v : `${f.name} cleared` };
    }
    case "ck_click": {
      const id = `${str(p.id)} ${str(p.name)}`;
      if (/express/i.test(id)) return { pay: true, sec: "payment", field: "method", val: `Paying with ${payName(id) || "express checkout"}` };
      if (/pay_button|complete|submit/i.test(id) || str(p.type) === "submit") return { pay: true };
      return null;
    }
    case "js_error": {
      if (str(p.src) !== "checkout_alert") return null;
      const msg = str(p.msg).trim();
      const code = str(p.code);
      return msg ? { err: code && !msg.toLowerCase().includes(code.toLowerCase()) ? `“${code}”: ${msg}` : msg, errSec: alertSec(str(p.target)) } : null;
    }
  }
  return null;
}

export type CkLine = { field: string; val: string };
export type CkScreen = {
  sections: { id: CkSec; name: string; state: "todo" | "now" | "done" | "error"; lines: string[] }[];
  errors: string[]; total: number | null; ship: number | null; items: number | null; codes: string[];
  bought: number | null; last: string | null;
};

/** The checkout screen as it was at time `at` (ms, same clock as the items). */
export function checkoutScreen(items: { t: number; label: string; ck?: CkInfo }[], at: number): CkScreen {
  const lines: Record<CkSec, Map<string, string>> = { contact: new Map(), delivery: new Map(), shipping: new Map(), payment: new Map() };
  const done = new Set<CkSec>();
  let errors: string[] = [], errSecs = new Set<CkSec>(), errAt = -1, lastSec: CkSec | null = null;
  let total: number | null = null, ship: number | null = null, count: number | null = null, bought: number | null = null, last: string | null = null;
  const codes = new Set<string>();
  for (const it of items) {
    if (it.t > at) break;
    const c = it.ck; if (!c) continue;
    last = it.label;
    if (c.total != null) total = c.total;
    if (c.ship != null) ship = c.ship;
    if (c.items != null) count = c.items;
    c.codes?.forEach((x) => codes.add(x));
    if (c.pay || c.start) { errors = []; errSecs = new Set(); }
    if (c.err) {
      // messages shown together (same moment) stay together; a later one replaces them
      if (it.t - errAt > 1500) { errors = []; errSecs = new Set(); }
      if (!errors.includes(c.err)) errors.push(c.err);
      if (c.errSec) errSecs.add(c.errSec);
      errAt = it.t;
    }
    if (c.sec) {
      if (c.field === "method" && c.sec === "payment") lines.payment.clear();
      lines[c.sec].set(c.field ?? c.val ?? "", c.val ?? "");
      lastSec = c.sec;
      if (errSecs.has(c.sec) && !c.err) { errSecs.delete(c.sec); if (!errSecs.size) errors = []; }
    }
    c.fills?.forEach((f) => { if (!lines[f.sec].has(f.field)) lines[f.sec].set(f.field, f.val); });
    c.done?.forEach((s) => done.add(s));
    if (c.buy != null) bought = c.buy;
  }
  const sections = CK_SECS.map(({ id, name }) => ({
    id, name, lines: [...lines[id].values()].filter(Boolean).slice(0, 8),
    state: (errSecs.has(id) ? "error" : done.has(id) ? "done" : lastSec === id || lines[id].size ? "now" : "todo") as CkScreen["sections"][number]["state"],
  }));
  return { sections, errors, total, ship, items: count, codes: [...codes], bought, last };
}

export type CkEnding = { tone: "good" | "bad" | "warn"; tag: string; title: string; lines: string[] };

/** How the checkout part ended, in words, for the card at the end of the recording. */
export function checkoutEnding(items: { t: number; label: string; ck?: CkInfo }[]): CkEnding | null {
  const ck = items.filter((i) => i.ck);
  if (!ck.length) return null;
  const end = checkoutScreen(ck, Infinity);
  const first = ck.find((i) => i.ck!.start) ?? ck[0], lastT = ck[ck.length - 1].t;
  const money = (v: number | null) => (v == null ? "" : `$${v.toFixed(2)}`);
  const span = spanWords(lastT - first.t);
  const tries = ck.filter((i) => i.ck!.pay).length;
  const errs = ck.filter((i) => i.ck!.err);
  const lastErr = errs.length ? errs[errs.length - 1].ck!.err! : null;
  if (end.bought != null || ck.some((i) => i.ck!.buy !== undefined)) {
    const buyAt = ck.find((i) => i.ck!.buy !== undefined)?.t ?? lastT;
    const pay = end.sections.find((s) => s.id === "payment")?.lines.find((l) => /^Paying with|selected$/.test(l));
    return {
      tone: "good", tag: "Bought in checkout", title: `Bought ${money(end.bought ?? end.total)}${pay ? ` with ${pay.replace(/^Paying with |\s*selected$/g, "")}` : ""}`,
      lines: [`${spanWords(buyAt - first.t)} from opening checkout to paying.`, ...(end.codes.length ? [`Discount: ${end.codes.join(", ")}.`] : [])],
    };
  }
  // the furthest section reached
  const reached = [...end.sections].reverse().find((s) => s.state !== "todo");
  const at = !reached ? "Contact" : reached.state === "done" ? (CK_SECS[CK_SECS.findIndex((s) => s.id === reached.id) + 1]?.name ?? "Payment") : reached.name;
  const left = ck.some((i) => i.ck!.left);
  const lines = [
    tries ? `Tried to pay ${tries === 1 ? "once" : `${tries} times`}${span ? ` over ${span}` : ""}.` : `${span ? `${span[0].toUpperCase()}${span.slice(1)} in checkout, ` : ""}never tapped Pay.`,
    ...(lastErr ? [`Last thing Shopify showed: "${lastErr}"`] : []),
    left ? "Went back to the store without buying." : "No order was placed.",
  ];
  const declined = lastErr && /declin|issue processing|payment.*(fail|error)/i.test(lastErr);
  return {
    tone: "bad", tag: `Didn't buy · left at ${at}`,
    title: declined ? `Payment failed. They didn't buy${end.total != null ? ` the ${money(end.total)} order` : ""}.` : `Left checkout at ${at}${end.total != null ? ` with ${money(end.total)} in the cart` : ""}.`,
    lines,
  };
}

function spanWords(ms: number): string {
  if (!(ms > 0)) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} h${r ? ` ${r} min` : ""}`;
}
