// Server actions are public POST endpoints: Next.js runs them before the page (and its sign-in check)
// is drawn, and their ids ship in the page scripts. With "Require sign-in" on, an action that doesn't
// check the visitor lets anyone change costs, the sales channels every number uses, targets... So
// every exported action must check sign-in first. The only exceptions are the sign-in steps themselves.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(__dirname);
const PUBLIC = new Set(["emailMeACode", "signInWithCode", "signOut", "signOutEverywhere"]);
const GUARD = /await require(Owner|Editor)\(\)|await myList\(|await canView\(\)/;

describe("server actions", () => {
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const src = readFileSync(join(DIR, file), "utf8");
    const re = /export async function (\w+)\([^]*?\n\}/g;
    for (const m of src.matchAll(re)) {
      const [body, name] = [m[0], m[1]];
      if (PUBLIC.has(name)) continue;
      it(`${file} ${name} checks sign-in before doing anything`, () => {
        // The check comes in the first lines, before anything is read or written.
        const head = body.split("\n").slice(1, 7).join("\n");
        const g = head.search(GUARD), work = body.search(/prisma\.|await (?!requireOwner|requireEditor|myList|canView)/);
        expect(g >= 0 && (work < 0 || body.indexOf(head) + g < work), `${name} in ${file} must start with await requireOwner()`).toBe(true);
      });
    }
  }
});
