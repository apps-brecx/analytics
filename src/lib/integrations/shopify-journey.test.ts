import { describe, expect, it, vi } from "vitest";
vi.mock("../db", () => ({ prisma: {} }));
import { journeyPending } from "./shopify";

const now = new Date().toISOString();
describe("journeyPending", () => {
  it("waits for Shopify's record on a new website order", () => {
    expect(journeyPending({ processedAt: now, sourceName: "web", customerJourneySummary: null }, null)).toBe(true);
    expect(journeyPending({ processedAt: now, sourceName: "web", customerJourneySummary: { ready: false } }, null)).toBe(true);
  });
  it("takes the record once Shopify says it is ready", () => {
    expect(journeyPending({ processedAt: now, sourceName: "web", customerJourneySummary: { ready: true } }, null)).toBe(false);
  });
  it("doesn't wait for marketplace orders or old orders", () => {
    expect(journeyPending({ processedAt: now, sourceName: "faire", customerJourneySummary: null }, null)).toBe(false);
    expect(journeyPending({ processedAt: "2026-01-01T00:00:00Z", sourceName: "web", customerJourneySummary: null }, null)).toBe(false);
  });
  it("waits for an order our tracking linked to a visit, whatever its source", () => {
    expect(journeyPending({ processedAt: now, sourceName: "shopify_draft_order", customerJourneySummary: null }, "v1")).toBe(true);
  });
});
