import { describe, expect, it } from "vitest";
import { hiddenCss, sameNames } from "./table-view";
import { csvCell, csvLine } from "./csv-cell";

describe("table view", () => {
  it("hides named columns, never cells that span several", () => {
    expect(hiddenCss("t", ["Channel", "Spend", "CTR"], ["CTR"])).toBe("#t>table>*>tr>:nth-child(3):not([colspan]){display:none}");
    expect(hiddenCss("t", ["Channel"], ["Gone"])).toBe("");
  });
  it("compares column sets in any order", () => {
    expect(sameNames(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameNames(["a"], ["a", "b"])).toBe(false);
  });
});

describe("csv", () => {
  it("writes plain numbers and blank for dashes", () => {
    expect(csvCell("\n−$1,319\n+4.2%\n")).toBe("-1319");
    expect(csvCell("$68.35")).toBe("68.35");
    expect(csvCell("–")).toBe("");
    expect(csvCell("$2,817\nKlaviyo only")).toBe("2817");
    expect(csvCell("0.91x")).toBe("0.91x");
    expect(csvCell("Ann Lee\n2nd order")).toBe("Ann Lee · 2nd order");
    expect(csvCell("#1234")).toBe("#1234");
  });
  it("quotes commas and never writes a formula", () => {
    expect(csvLine(["a,b", '6" cup', "=SUM(A1)", "-5", "-x"])).toBe('"a,b","6"" cup",\'=SUM(A1),-5,\'-x');
  });
});
