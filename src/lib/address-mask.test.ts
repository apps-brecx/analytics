import { afterEach, describe, expect, it, vi } from "vitest";
import { FULL, fullAddress, fullSearch, maskScript, withHeader } from "./address-mask";

type St = Record<string, unknown> | null;
/** A pretend browser: a history list, an address bar and the two events the script listens to. */
function browser(url: string, state: St = null) {
  const list: { url: string; state: St }[] = [{ url, state }];
  let at = 0;
  const on: Record<string, ((e: unknown) => void)[]> = {};
  const abs = (u: unknown) => new URL(String(u), `https://a.test${list[at].url}`);
  const text = (u: URL) => u.pathname + u.search + u.hash;
  const location = {
    origin: "https://a.test", reloads: 0, reload() { this.reloads++; },
    get href() { return abs(list[at].url).href; }, get pathname() { return abs(list[at].url).pathname; }, get search() { return abs(list[at].url).search; }, get hash() { return abs(list[at].url).hash; },
  };
  const history = {
    get state() { return list[at].state; },
    pushState(s: St, _t: string, u?: unknown) { const n = { state: s, url: u == null ? list[at].url : text(abs(u)) }; list.splice(++at, list.length, n); },
    replaceState(s: St, _t: string, u?: unknown) { list[at] = { state: s, url: u == null ? list[at].url : text(abs(u)) }; },
  };
  const go = (n: number) => { at += n; (on.popstate ?? []).forEach((f) => f({ state: history.state })); };
  const listen = (name: string, f: (e: unknown) => void) => { (on[name] ??= []).push(f); };
  vi.stubGlobal("window", { location, history });
  const run = (saved = "") => new Function("history", "location", "addEventListener", maskScript(saved))(history, location, listen);
  return { list, location, history, go, listen, run, bar: () => list[at].url };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("clean addresses", () => {
  it("hides the dates and keeps the page's own filters exactly as written", () => {
    const b = browser("/"); b.run();
    b.history.pushState({ __NA: true }, "", "/orders?range=custom&from=2026-12-01&to=2026-12-05&compare=none&q=a%20b&model=house&window=30&sort=total#x");
    expect(b.bar()).toBe("/orders?q=a%20b&sort=total#x");
    expect(fullAddress()).toBe("/orders?range=custom&from=2026-12-01&to=2026-12-05&compare=none&q=a%20b&model=house&window=30&sort=total");
    expect(fullSearch()).toContain("range=custom");
  });
  it("a date change on the same page is still its own step back, the page's own refresh is not", () => {
    const b = browser("/"); b.run();
    b.history.pushState({}, "", "/orders?range=7d");
    b.history.pushState({}, "", "/orders?range=today");
    b.history.pushState({}, "", "/orders?range=today");
    expect(b.list.map((e) => e.url)).toEqual(["/", "/orders", "/orders"]);
    b.go(-1);
    expect(fullAddress()).toBe("/orders?range=7d");
  });
  it("going back shows Next.js the full address, then hides it again", () => {
    vi.useFakeTimers();
    const b = browser("/"); b.run();
    let seen = "";
    b.listen("popstate", () => { seen = b.location.href; });
    b.history.pushState({}, "", "/orders?range=7d&sort=total");
    b.history.pushState({}, "", "/products?range=today");
    b.go(-1);
    expect(seen).toBe("https://a.test/orders?range=7d&sort=total");
    vi.runAllTimers();
    expect(b.bar()).toBe("/orders?sort=total");
    expect(fullAddress()).toBe("/orders?range=7d&sort=total");
  });
  it("code that edits the visible address keeps the entry's dates", () => {
    const b = browser("/"); b.run();
    b.history.pushState({ __NA: true }, "", "/ads?range=7d&find=old");
    b.history.replaceState(b.history.state, "", "/ads?find=new");
    expect(b.bar()).toBe("/ads?find=new");
    expect(fullAddress()).toBe("/ads?range=7d&find=new");
    b.history.replaceState({ ...b.history.state, __saStep: 3 }, "");
    expect(b.history.state).toMatchObject({ __saStep: 3, [FULL]: "/ads?range=7d&find=new" });
  });
  it("leaves shared reports and sign-in alone", () => {
    const b = browser("/r/abc?range=7d"); b.run();
    b.history.replaceState({}, "", "/r/abc?range=30d&compare=none");
    expect(b.bar()).toBe("/r/abc?range=30d&compare=none");
    expect(fullAddress()).toBe("/r/abc?range=30d&compare=none");
  });
  it("an old link with dates is read from the address bar until it is hidden", () => {
    const b = browser("/orders?range=90d"); b.run("range=7d&compare=previous_period");
    expect(b.location.reloads).toBe(0);
    expect(fullSearch()).toBe("?range=90d");
    b.history.replaceState({ __NA: true }, "", "/orders?range=90d");
    expect(b.bar()).toBe("/orders");
    expect(fullSearch()).toBe("?range=90d");
  });
});

describe("reloading a tab", () => {
  const reload = (mine: string, saved: string) => { const b = browser("/orders?sort=total", { [FULL]: `/orders?${mine}&sort=total`, __saStep: 2 }); b.run(saved); return b; };
  it("does nothing more when the server drew the tab's own dates", () => {
    expect(reload("range=7d&compare=previous_period&model=house&window=30", "range=7d&compare=previous_period").location.reloads).toBe(0);
    expect(reload("range=30d", "").location.reloads).toBe(0);
  });
  it("asks again with the tab's own dates when another tab picked others since", () => {
    const b = reload("range=today&compare=none", "range=7d&compare=previous_period");
    expect(b.location.reloads).toBe(1);
    expect(b.bar()).toBe("/orders?range=today&compare=none&sort=total");
    expect(b.history.state).toMatchObject({ __saStep: 2 });
    b.run("range=7d&compare=previous_period"); // the second answer: its address has the dates, so it never asks a third time
    expect(b.location.reloads).toBe(1);
  });
  it("hand-picked comparison dates are always spelled out for the server", () => {
    const q = "range=7d&compare=custom&cfrom=2026-01-01&cto=2026-01-03";
    expect(reload(q, q).location.reloads).toBe(1);
  });
});

describe("filling in what an address leaves out", () => {
  const drawn = "?range=custom&from=2026-12-01&to=2026-12-05&compare=none&model=markov&window=7";
  it("adds the dates, model and lookback the page was drawn with", () => {
    expect(withHeader(new URLSearchParams("sort=total"), drawn)?.toString()).toBe("sort=total&range=custom&from=2026-12-01&to=2026-12-05&compare=none&model=markov&window=7");
  });
  it("never changes what the address says", () => {
    expect(withHeader(new URLSearchParams("range=today"), drawn)?.toString()).toBe("range=today&model=markov&window=7");
    expect(withHeader(new URLSearchParams("range=today&model=house&window=30"), drawn)).toBeNull();
  });
});
