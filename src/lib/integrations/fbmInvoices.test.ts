import { describe, expect, it } from "vitest";
import { invoiceDiff, monthDiffs, spread } from "./fbmInvoices";

const ch = (channel: string, invoiced: number, recorded: number, labels = 10, recordedLabels = labels) => ({ channel, labels, invoiced, recorded, recordedLabels });

describe("invoiceDiff", () => {
  it("counts only this store's channels and takes its share of credits", () => {
    const d = invoiceDiff({ total: 1000, refund: 50, unmatched: 0, partial: false, byChannel: [ch("shopify", 600, 550), ch("target", 200, 190), ch("amazon", 200, 180)] });
    expect(d.billed).toBe(800);
    expect(d.recorded).toBe(740);
    expect(d.refundShare).toBe(40); // 50 x 800/1000
    expect(d.adjustment).toBe(20); // 800 - 740 - 40
    expect(d.otherChannelsBilled).toBe(200);
  });
  it("adds nothing for an invoice saved without a breakdown", () => {
    expect(invoiceDiff({ total: 500, refund: 0, unmatched: 0, partial: true, byChannel: [ch("shopify", 500, 0, 0, 0)] }).adjustment).toBe(0);
  });
  it("can be negative when the carrier billed less than the label prices", () => {
    expect(invoiceDiff({ total: 100, refund: 0, unmatched: 0, partial: false, byChannel: [ch("temu", 100, 110)] }).adjustment).toBe(-10);
  });
});

describe("monthDiffs", () => {
  it("adds invoices up per month, newest first", () => {
    const m = monthDiffs([
      { month: "2026-10", total: 100, refund: 0, unmatched: 3, partial: false, byChannel: [ch("shopify", 100, 90)] },
      { month: "2026-11", total: 100, refund: 0, unmatched: 0, partial: false, byChannel: [ch("shopify", 100, 95)] },
      { month: "2026-11", total: 50, refund: 0, unmatched: 0, partial: true, byChannel: [ch("shopify", 50, 0)] },
    ]);
    expect(m.map((x) => [x.month, x.invoices, x.partialInvoices, x.adjustment, x.unmatched])).toEqual([["2026-11", 2, 1, 5, 0], ["2026-10", 1, 0, 10, 3]]);
  });
});

describe("spread", () => {
  it("splits by label cost and adds up exactly", () => {
    const s = spread(10, [{ id: "a", cost: 1 }, { id: "b", cost: 1 }, { id: "c", cost: 1 }]);
    expect(s.reduce((a, x) => a + x.amount, 0)).toBeCloseTo(10, 6);
    expect(s[0].amount).toBeCloseTo(3.3334, 4);
  });
  it("gives nothing when there is nothing to spread over", () => {
    expect(spread(10, [])).toEqual([]);
    expect(spread(0, [{ id: "a", cost: 5 }])).toEqual([]);
  });
});
