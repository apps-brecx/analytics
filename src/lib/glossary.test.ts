import { describe, expect, it } from "vitest";
import { GLOSSARY, isTerm, termText } from "./glossary";
import { CARDS } from "./metrics";

describe("glossary", () => {
  it("explains every Summary card", () => {
    const missing = CARDS.filter((c) => !isTerm(c.key)).map((c) => c.key);
    expect(missing).toEqual([]);
  });
  it("gives each card its glossary wording", () => {
    const net = CARDS.find((c) => c.key === "netSales")!;
    expect(net.formula).toBe(termText("netSales"));
    expect(net.formula).toContain("Gross sales − discounts − returns");
  });
  it("has a name and a plain sentence for every entry", () => {
    for (const [k, t] of Object.entries(GLOSSARY)) {
      expect(t.label, k).toBeTruthy();
      expect(t.what.endsWith(".") || t.what.endsWith(")"), `${k}: what should be a sentence`).toBe(true);
    }
  });
});
