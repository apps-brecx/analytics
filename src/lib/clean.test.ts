import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanDeep, cleanText, moneyOrNull, safeDecode } from "./clean";
import { withTimeout } from "./live/queue";
import { stuckAfterMs } from "./live/scheduler";

describe("text the database can't store", () => {
  it("drops NUL and mends half-emoji, keeps everything else", () => {
    expect(cleanText("Save\u000030%")).toBe("Save30%");
    expect(cleanText("x\ud800y")).toBe("x�y");
    expect(cleanText("🎁 Gift & Save 30%")).toBe("🎁 Gift & Save 30%");
    const s = "plain"; expect(cleanText(s)).toBe(s);
  });
  it("cleans every string in a write, leaves dates, numbers, buffers and untouched objects alone", () => {
    const d = new Date(0), b = Buffer.from([0, 1, 2]);
    const args = { data: { a: "a\u0000b", n: 5, d, b, list: ["ok", "x\udc00"], props: { "k\u0000": "v" } }, where: { id: "1" } };
    const out = cleanDeep(args);
    expect(out.data.a).toBe("ab");
    expect(out.data.d).toBe(d);
    expect(out.data.b).toBe(b);
    expect(out.data.list).toEqual(["ok", "x�"]);
    expect(out.data.props).toEqual({ k: "v" });
    expect(out.where).toBe(args.where); // nothing to clean: same object, no copy
    expect(args.data.a).toBe("a\u0000b"); // the caller's object is not changed
  });
});

describe("money from outside", () => {
  it("keeps amounts that fit a money column, refuses the rest", () => {
    expect(moneyOrNull(12.345)).toBe(12.35);
    expect(moneyOrNull("19.99")).toBe(19.99);
    expect(moneyOrNull(1e15)).toBeNull();
    expect(moneyOrNull("abc")).toBeNull();
    expect(moneyOrNull(Infinity)).toBeNull();
    expect(moneyOrNull(null)).toBeNull();
  });
});

describe("decoding shoppers' links", () => {
  it("never throws on a stray %", () => {
    expect(safeDecode("Finish Your Order & Save 30%")).toBe("Finish Your Order & Save 30%");
    expect(safeDecode("%E0%A4%A")).toBe("%E0%A4%A");
    expect(safeDecode("Save%2030%25")).toBe("Save 30%");
  });
  it("is the only way decodeURIComponent is used in the app (or it sits inside a try)", () => {
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f) && !p.endsWith(join("lib", "clean.ts"))) {
          readFileSync(p, "utf8").split("\n").forEach((line, i) => { if (/decodeURI(Component)?\(/.test(line) && !/\btry\b/.test(line)) bad.push(`${p}:${i + 1}`); });
        }
      }
    };
    walk(join(__dirname, ".."));
    expect(bad).toEqual([]);
  });
});

describe("background work can't jam", () => {
  it("a call that never answers is given up after its time", async () => {
    await expect(withTimeout(new Promise(() => {}), 20, "order 1")).rejects.toThrow(/order 1 took longer/);
    await expect(withTimeout(Promise.resolve(7), 1000, "x")).resolves.toBe(7);
  });
  it("a run counts as stuck after 30 minutes or 4 turns, whichever is longer", () => {
    expect(stuckAfterMs(2 * 60_000)).toBe(30 * 60_000);
    expect(stuckAfterMs(60 * 60_000)).toBe(240 * 60_000);
  });
});
