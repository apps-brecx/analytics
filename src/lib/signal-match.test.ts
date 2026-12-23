import { describe, expect, it } from "vitest";
import { browserVersion, deviceSignature, ownLine, ownLine6, pickEarlier, pickOnPhone, trustworthy, type Earlier, type OnPhone } from "./signal-match";
import type { IncomingBatch } from "./events";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";
const batch = (p: object = {}, b: object = {}) => ({ v: "visitor01", s: "session01", tz: "America/New_York", lang: "en-US", e: [{ t: "session_start", ts: 1, p: { sw: 402, sh: 874, hc: 4, ...p } }], ...b }) as unknown as IncomingBatch;
const day = (d: number) => new Date(Date.UTC(2026, 11, d));
const c = (id: string, over: Partial<Earlier> = {}): Earlier => ({ id, group: id, lastSeen: day(10), version: 27, sameClick: false, rareProduct: false, ...over });
const now = { firstSeen: day(12), version: 27 };

describe("own line or shared address", () => {
  it("knows home lines by their names", () => {
    expect(ownLine("73.1.2.3", ["c-73-1-2-3.hsd1.ca.comcast.net"])).toBe(true);
    expect(ownLine("76.10.2.3", ["syn-076-010-002-003.res.spectrum.com"])).toBe(true);
    expect(ownLine("24.184.193.162", ["ool-18b8c1a2.dyn.optonline.net"])).toBe(true);
    expect(ownLine("1.2.3.4", ["4.3.2.1.dsl.example.net"])).toBe(true);
  });
  it("treats carriers, clouds, IPv6 and unnamed addresses as shared", () => {
    expect(ownLine("174.192.1.5", ["5.sub-174-192-1.myvzw.com"])).toBe(false);
    expect(ownLine("174.192.1.5", ["mobile-174-192-1-5.mycingular.net"])).toBe(false);
    expect(ownLine("3.4.5.6", ["ec2-3-4-5-6.compute-1.amazonaws.com"])).toBe(false);
    expect(ownLine("73.1.2.3", [])).toBe(false);
    expect(ownLine("73.1.2.3", ["gateway.example.com"])).toBe(false);
    expect(ownLine("2601:0000:0000:0001:0000:0000:0000:0001", ["x-2601.example.net"])).toBe(false);
  });
});

it("takes an IPv6 network as one home or phone, except behind relays and data centers", () => {
  for (const n of ["Comcast Cable Communications, LLC", "T-Mobile USA, Inc.", "Verizon Business", "Google Fiber Inc."]) expect(ownLine6(n)).toBe(true);
  for (const n of ["Fastly, Inc.", "Cloudflare, Inc.", "Akamai Technologies, Inc.", "Amazon.com, Inc.", "Google LLC", "HostRoyale Technologies Pvt Ltd", null]) expect(ownLine6(n)).toBe(false);
});

describe("device signature", () => {
  it("is the same turned sideways and after a browser update, different for another phone", () => {
    const a = deviceSignature(batch(), IPHONE);
    expect(a).toBeTruthy();
    expect(deviceSignature(batch({ sw: 874, sh: 402 }), IPHONE.replace("27.2", "28.0"))).toBe(a);
    expect(deviceSignature(batch({ sw: 440, sh: 956 }), IPHONE)).not.toBe(a);
    expect(deviceSignature(batch({}, { lang: "es-US" }), IPHONE)).not.toBe(a);
  });
  it("is nothing when too little is known", () => {
    expect(deviceSignature(batch({ sh: undefined }), IPHONE)).toBeNull();
    expect(deviceSignature(batch({}, { tz: undefined }), IPHONE)).toBeNull();
  });
  it("reads browser versions", () => { expect(browserVersion(IPHONE)).toBe(27); expect(browserVersion("")).toBeNull(); });
});

describe("pickEarlier", () => {
  const home = { own: true, shoppers: 2 }, shared = { own: false, shoppers: 2 };
  it("matches the one earlier browser on a home line", () => expect(pickEarlier([c("a")], now, home)?.id).toBe("a"));
  it("leaves two shoppers who both fit alone", () => expect(pickEarlier([c("a"), c("b")], now, home)).toBeNull());
  it("takes the latest browser of one shopper who cleared more than once", () =>
    expect(pickEarlier([c("a", { group: "p", lastSeen: day(5) }), c("b", { group: "p" })], now, home)?.id).toBe("b"));
  it("does not match a browser still in use, a newer version, or one from too long ago", () => {
    expect(pickEarlier([c("a", { lastSeen: day(13) })], now, home)).toBeNull();
    expect(pickEarlier([c("a", { version: 28 })], now, home)).toBeNull();
    expect(pickEarlier([c("a", { lastSeen: new Date(Date.UTC(2026, 9, 1)) })], now, home)).toBeNull();
  });
  it("needs more than the address on a shared connection", () => {
    expect(pickEarlier([c("a")], now, shared)).toBeNull();
    expect(pickEarlier([c("a", { rareProduct: true })], now, shared)?.id).toBe("a");
    expect(pickEarlier([c("a", { sameClick: true })], now, shared)?.id).toBe("a");
    expect(pickEarlier([c("a", { sameClick: true, lastSeen: day(1) })], now, shared)).toBeNull();
  });
  it("matches nobody in a crowd", () => expect(pickEarlier([c("a")], now, { own: true, shoppers: 7 })).toBeNull());
});

it("stops matching when too many turn out wrong", () => {
  expect(trustworthy({ confirmed: 3, wrong: 5 })).toBe(true); // too few to judge
  expect(trustworthy({ confirmed: 27, wrong: 3 })).toBe(true);
  expect(trustworthy({ confirmed: 20, wrong: 5 })).toBe(false);
});

describe("pickOnPhone", () => {
  const o = (id: string, over: Partial<OnPhone> = {}): OnPhone => ({ id, group: id, lastSeen: day(12), app: true, sameClick: false, sameProduct: true, ...over });
  const at = { at: new Date(day(12).getTime() + 3_600_000), app: false }, home = { own: true, shoppers: 2 }, shared = { own: false, shoppers: 2 };
  it("joins an app's browser and the phone's own over the same product at home", () => expect(pickOnPhone([o("a")], at, home)?.id).toBe("a"));
  it("needs an app on one side", () => { expect(pickOnPhone([o("a", { app: false })], at, home)).toBeNull(); expect(pickOnPhone([o("a", { app: false })], { ...at, app: true }, home)?.id).toBe("a"); });
  it("needs something in common", () => expect(pickOnPhone([o("a", { sameProduct: false })], at, home)).toBeNull());
  it("needs the ad click on a shared address", () => { expect(pickOnPhone([o("a")], at, shared)).toBeNull(); expect(pickOnPhone([o("a", { sameClick: true })], at, shared)?.id).toBe("a"); });
  it("leaves two of the same phone alone, a day later alone, and a crowd alone", () => {
    expect(pickOnPhone([o("a"), o("b", { sameProduct: false })], at, home)).toBeNull();
    expect(pickOnPhone([o("a", { lastSeen: day(10) })], at, home)).toBeNull();
    expect(pickOnPhone([o("a")], at, { own: true, shoppers: 7 })).toBeNull();
  });
});
