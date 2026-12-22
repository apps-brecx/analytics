import { describe, expect, it } from "vitest";
import { inSection, isStandard, menuPageOf, myMenu, readOpen, toSaved, visible, type Menu } from "./side-menu";
import { arranged, hrefToStar, readStars } from "./stars";

const STD: Menu = {
  main: [
    { href: "/", label: "Home", icon: "home", also: ["/insights"] },
    { href: "/site", label: "Website", icon: "website", subs: [["/site", "Overview"], ["/site/visitors", "Visitors"], ["/site/sessions", "Recordings"]] },
    { href: "/orders", label: "Sales", icon: "sales", folder: true, subs: [["/orders", "Orders"], ["/products", "Products"], ["/profit", "Profit"]] },
    { href: "/marketing", label: "Marketing", icon: "channels", folder: true, subs: [["/marketing", "Channels & attribution"], ["/creative", "Ads"]] },
    { href: "/reports", label: "Reports", icon: "reports", subs: [["/reports", "All reports"], ["/reports/cards", "My cards"], ["/lists", "Lists"]] },
  ],
  setup: [{ href: "/settings", label: "Settings", icon: "settings", folder: true, subs: [["/settings", "People & targets"], ["/costs", "Costs"]] }],
};

describe("myMenu", () => {
  it("gives the standard menu when nothing is saved or the saved value is junk", () => {
    expect(visible(myMenu(STD, null)).main.map((s) => [s.href, s.subs])).toEqual(STD.main.map((s) => [s.href, s.subs]));
    expect(isStandard(myMenu(STD, { v: 9 }), STD)).toBe(true);
  });

  it("applies order, names and hidden pages, and keeps pages added later", () => {
    const m = myMenu(STD, { v: 2, top: [], setup: [], main: [{ href: "/marketing", label: "  My   ads " }, { href: "/orders", subs: [{ href: "/products", hidden: true }, { href: "/orders", label: "All orders" }] }, { href: "/gone" }] });
    expect(m.main.map((s) => s.href)).toEqual(["/marketing", "/orders", "/", "/site", "/reports"]);
    expect(m.main[0].label).toBe("My ads");
    expect(visible(m).main[1].subs).toEqual([["/orders", "All orders"], ["/profit", "Profit"]]);
  });

  it("saves only what differs, reads back the same menu, and leaves pinned reports out", () => {
    const m = myMenu(STD, null);
    m.main.unshift(...m.main.splice(3, 1));
    m.main[0].hidden = true;
    const saved = toSaved(m);
    expect(saved.main[0]).toEqual({ href: "/marketing", hidden: true, subs: [{ href: "/marketing" }, { href: "/creative" }] });
    expect(myMenu(STD, saved)).toEqual(m);
    expect(isStandard(m, STD)).toBe(false);
    const p = myMenu(STD, null);
    p.main[4].subs.push({ href: "/reports/clx123", label: "Weekly", std: "Weekly", hidden: false });
    expect(isStandard(p, STD)).toBe(true);
  });

  it("leaves out a group whose pages are all hidden", () => {
    const m = myMenu(STD, null);
    m.main[3].subs.forEach((s) => { s.hidden = true; });
    expect(visible(m).main.map((s) => s.href)).toEqual(["/", "/site", "/orders", "/reports"]);
  });
});

describe("a menu saved in the old layout", () => {
  const old = (main: unknown[], setup: unknown[] = []) => ({ v: 1, main, setup });

  it("keeps names and hidden pages wherever the page is now", () => {
    const m = myMenu(STD, old([{ href: "/", subs: [{ href: "/", label: "Today" }] }, { href: "/orders", label: "Sold" }, { href: "/products", hidden: true }, { href: "/marketing", label: "Ads and more", subs: [{ href: "/marketing" }, { href: "/creative", hidden: true }] }, { href: "/lists", label: "Saved" }]));
    expect(m.main[0].label).toBe("Today");
    expect(m.main[2]).toMatchObject({ label: "Sales", hidden: false });
    expect(m.main[2].subs.map((s) => [s.label, s.hidden])).toEqual([["Sold", false], ["Products", true], ["Profit", false]]);
    expect(m.main[3].label).toBe("Ads and more");
    expect(m.main[3].subs[1].hidden).toBe(true);
    expect(m.main[4].subs.map((s) => s.label)).toEqual(["All reports", "My cards", "Saved"]);
  });

  it("follows the new order unless the person had moved things", () => {
    const site = (subs: string[]) => old([{ href: "/site", subs: subs.map((href) => ({ href })) }]);
    expect(myMenu(STD, site(["/site", "/site/sessions", "/site/visitors"])).main[1].subs.map((s) => s.href)).toEqual(["/site", "/site/visitors", "/site/sessions"]);
    expect(myMenu(STD, site(["/site/sessions", "/site", "/site/visitors"])).main[1].subs.map((s) => s.href)).toEqual(["/site/sessions", "/site", "/site/visitors"]);
  });

  it("starts the groups in the new order", () => {
    expect(myMenu(STD, old([{ href: "/reports" }, { href: "/site", subs: [{ href: "/site" }] }, { href: "/" }])).main.map((s) => s.href)).toEqual(["/", "/site", "/orders", "/marketing", "/reports"]);
  });

  it("keeps a hidden section hidden as one line", () => {
    const m = myMenu(STD, old([{ href: "/marketing", hidden: true, subs: [{ href: "/marketing" }, { href: "/creative" }] }]));
    expect(m.main[3].hidden).toBe(true);
    expect(m.main[3].subs.every((s) => !s.hidden)).toBe(true);
  });
});

describe("where you are", () => {
  it("finds the page and its section", () => {
    expect(menuPageOf("/reports/cards/abc", ["/", "/reports", "/reports/cards"])).toBe("/reports/cards");
    expect(menuPageOf("/search", ["/", "/reports"])).toBe("/search");
    expect(inSection(STD.main[0], "/insights")).toBe(true);
    expect(inSection(STD.main[2], "/products")).toBe(true);
  });
  it("reads the open groups and drops anything else", () => {
    expect(readOpen(encodeURIComponent("/site|/orders|javascript:1"))).toEqual(["/site", "/orders"]);
    expect(readOpen("%E0%A4%A")).toEqual([]);
  });
});

describe("stars", () => {
  it("only keeps pages of this dashboard, once each", () => {
    expect(readStars([{ href: "/orders", label: "Orders" }, { href: "/orders", label: "Again" }, { href: "//evil.com", label: "x" }, { href: "https://evil.com", label: "x" }, { href: "/\\evil.com", label: "x" }, { href: "/a b", label: "x" }, 5])).toEqual([{ href: "/orders", label: "Orders" }]);
    expect(readStars(null)).toEqual([]);
  });
  it("rearranges only what is starred", () => {
    const l = [{ href: "/orders", label: "Orders" }, { href: "/profit", label: "Profit" }, { href: "/site", label: "Website" }];
    expect(arranged(l, ["/site", "/orders", "/site", "/gone"])!.map((s) => s.href)).toEqual(["/site", "/orders"]);
    expect(arranged(l, "junk")).toBe(null);
  });
  it("keeps which page or order is shown, not the dates", () => {
    expect(hrefToStar("/site/pages/product", new URLSearchParams("path=/products/vanilla&range=last7&dev=mobile"))).toBe("/site/pages/product?path=%2Fproducts%2Fvanilla");
    expect(hrefToStar("/orders", new URLSearchParams("range=last7"))).toBe("/orders");
  });
});
