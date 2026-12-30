import { describe, expect, it } from "vitest";
import { gently, makeLine } from "./gentle";

const burn = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms); };

describe("gently", () => {
  it("lets other work in between the pieces", async () => {
    let longest = 0, last = performance.now();
    const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
    await gently(Array.from({ length: 10 }, (_, i) => i), () => burn(30));
    clearInterval(beat);
    expect(longest).toBeLessThan(150); // in one go it would be 300
  });
  it("handles every item in order", async () => {
    const seen: number[] = [];
    await gently([1, 2, 3], (x) => { seen.push(x); });
    expect(seen).toEqual([1, 2, 3]);
  });
});

describe("makeLine", () => {
  it("runs one job at a time and carries on after a failure", async () => {
    const line = makeLine();
    let running = 0, most = 0;
    const job = (fail: boolean) => line(async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (fail) throw new Error("no");
      return "ok";
    });
    const out = await Promise.allSettled([job(false), job(true), job(false)]);
    expect(out.map((o) => o.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect(most).toBe(1);
  });
});
