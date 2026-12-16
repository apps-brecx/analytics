import { describe, expect, it } from "vitest";
import { isStandard, myMenu, toSaved, visible, type Section } from "./side-menu";

const MAIN: Section[] = [
  { href: "/", label: "Home", icon: "summary", subs: [["/", "Overview"], ["/live", "Live now"]] },
  { href: "/marketing", label: "Marketing", icon: "channels", subs: [["/marketing", "Channels"], ["/attribution", "Attribution"]] },
  { href: "/products", label: "Products", icon: "products" },
];
const SETUP: Section[] = [{ href: "/settings", label: "Settings", icon: "settings" }];

describe("myMenu", () => {
  it("gives the standard menu when nothing is saved or the saved value is junk", () => {
    expect(visible(myMenu(MAIN, SETUP, null).main)).toEqual(MAIN.map((s) => ({ ...s, phoneMore: undefined })));
    expect(isStandard(myMenu(MAIN, SETUP, { v: 2 }), MAIN, SETUP)).toBe(true);
  });

  it("applies order, names and hidden pages, and keeps pages added later", () => {
    const m = myMenu(MAIN, SETUP, { v: 1, setup: [], main: [
      { href: "/products", label: "  My   products " },
      { href: "/", subs: [{ href: "/live", hidden: true }, { href: "/", label: "Today" }] },
      { href: "/gone" },
    ] });
    expect(m.main.map((s) => s.href)).toEqual(["/products", "/", "/marketing"]);
    expect(m.main[0].label).toBe("My products");
    const v = visible(m.main);
    expect(v[1].subs).toEqual([["/", "Today"]]);
    expect(v[2].subs).toEqual([["/marketing", "Channels"], ["/attribution", "Attribution"]]);
  });

  it("saves only what differs and reads back the same menu", () => {
    const m = myMenu(MAIN, SETUP, null);
    m.main.reverse();
    m.main[0].hidden = true;
    m.main[1].label = "Ads and channels";
    const saved = toSaved(m);
    expect(saved.main[0]).toEqual({ href: "/products", hidden: true });
    expect(myMenu(MAIN, SETUP, saved)).toEqual(m);
    expect(isStandard(m, MAIN, SETUP)).toBe(false);
  });
});
