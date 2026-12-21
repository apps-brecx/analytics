import { describe, expect, it } from "vitest";
import { makeLimiter } from "./limit";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("makeLimiter", () => {
  it("never runs more than max at once and runs everything in line", async () => {
    const lim = makeLimiter(2, 5_000, 100);
    let now = 0, peak = 0;
    const out = await Promise.all(Array.from({ length: 10 }, (_, i) => lim.run(async () => { now++; peak = Math.max(peak, now); await sleep(5); now--; return i; })));
    expect(peak).toBe(2);
    expect(out).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(lim.stats()).toEqual({ running: 0, waiting: 0 });
  });

  it("gives up on a request that waited too long, without running it", async () => {
    const lim = makeLimiter(1, 10, 100);
    let ran = false;
    const slow = lim.run(() => sleep(50));
    const late = await lim.run(async () => { ran = true; return 1; });
    expect(late).toBeNull();
    expect(ran).toBe(false);
    await slow;
    expect(lim.stats()).toEqual({ running: 0, waiting: 0 });
  });

  it("refuses at once when the line is full", async () => {
    const lim = makeLimiter(1, 1_000, 1);
    const a = lim.run(() => sleep(20)), b = lim.run(() => sleep(1));
    expect(await lim.run(async () => 1)).toBeNull();
    await Promise.all([a, b]);
  });

  it("frees the turn when the work throws", async () => {
    const lim = makeLimiter(1, 1_000, 10);
    await expect(lim.run(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await lim.run(async () => 2)).toBe(2);
  });
});
