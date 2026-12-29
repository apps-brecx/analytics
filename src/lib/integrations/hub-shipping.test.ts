import { describe, expect, it } from "vitest";
import { HUB_HOME, hubUrl } from "../connect/creds";
import { labelPrice, labelsStopped, missedFrom } from "./inventoryHub";
import { searchLabel } from "../order-list";

describe("where Inventory Hub is read", () => {
  it("reads an old host's address as the hub's own domain", () => {
    expect(hubUrl("https://inventory-hub-1-qvxk.onrender.com/")).toBe(HUB_HOME);
    expect(hubUrl("https://inventory-hub.onrender.com")).toBe(HUB_HOME);
  });
  it("leaves every other address alone", () => {
    expect(hubUrl("https://inventory.brecx.com/")).toBe(HUB_HOME);
    expect(hubUrl("http://localhost:4100")).toBe("http://localhost:4100");
    expect(hubUrl("https://inventory-hub.onrender.com.example.com")).toBe("https://inventory-hub.onrender.com.example.com");
    expect(hubUrl("")).toBe("");
  });
});

describe("label costs", () => {
  it("never takes what the customer paid for shipping as the label's cost", () => {
    expect(labelPrice({ shipping: 4.95, shippingSource: "fbm-app" })).toBeNull();
    expect(labelPrice({ shipping: 9.63, shippingSource: "veeqo" })).toBe(9.63);
  });
  it("notices when shipped orders stop getting a cost, not one late label", () => {
    expect(labelsStopped({ shipped: 400, missing: 400 })).toBe(true);
    expect(labelsStopped({ shipped: 400, missing: 4 })).toBe(false);
    expect(labelsStopped({ shipped: 3, missing: 3 })).toBe(false);
  });
  it("reads product costs again from the last day read, at most 60 days back", () => {
    expect(missedFrom("2026-12-23", "2026-12-29")).toBe("2026-12-23");
    expect(missedFrom("2026-01-01", "2026-12-29")).toBe("2026-10-30");
  });
});

describe("a search in a few words", () => {
  it("says when it is certain, likely, or only the ad's keyword", () => {
    const terms = [{ q: "sugar free syrup", clicks: 2 }];
    expect(searchLabel({ exact: true, terms, keyword: null })).toBe("“sugar free syrup”");
    expect(searchLabel({ exact: false, terms, keyword: null })).toBe("likely “sugar free syrup”");
    expect(searchLabel({ exact: false, terms: [], keyword: "coffee syrup" })).toBe("ad keyword “coffee syrup”");
  });
});
