import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ prisma: {} }));
import { trackingDropped } from "./site-tag";

describe("trackingDropped", () => {
  it("flags a sharp drop against a usual hour", () => {
    // The theme switch: ~3,000 events an hour fell to about 200.
    expect(trackingDropped({ lastHour: 239, last20: 60, usual: 3000 })).toBe(true);
    expect(trackingDropped({ lastHour: 2400, last20: 700, usual: 3000 })).toBe(false);
  });
  it("flags 20 silent minutes even if the hour started well", () => {
    expect(trackingDropped({ lastHour: 1500, last20: 0, usual: 3000 })).toBe(true);
  });
  it("stays quiet at night when there is too little to judge", () => {
    expect(trackingDropped({ lastHour: 10, last20: 0, usual: 150 })).toBe(false);
  });
});
