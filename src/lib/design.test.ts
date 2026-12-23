// One look for every button, box and label. This reads the code of every page and fails when something is drawn its own
// way instead of with the shared classes described at the top of "Buttons, dropdowns and text boxes" in globals.css.
// scripts/page-check/look.ts then measures the real pages in a browser.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const files = (function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".tsx") ? [p] : []; });
})(SRC).map((path) => ({ name: path.slice(SRC.length + 1).replace(/\\/g, "/"), text: readFileSync(path, "utf8") }));

/** The opening tag starting at `i`, read past any {…} inside it. */
function openTag(s: string, i: number) {
  let depth = 0, quote = "";
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (depth === 0 && c === '"') quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return s.slice(i, j + 1);
  }
  return s.slice(i);
}
const tags = (names: string) => files.flatMap(({ name, text }) => [...text.matchAll(new RegExp(`<(?:${names})\\b(?!<)`, "g"))].map((m) => {
  const tag = openTag(text, m.index);
  const cls = /className=(?:"([^"]*)"|\{([\s\S]*?)\}(?=\s|\/?>))/.exec(tag);
  return { where: `${name}:${text.slice(0, m.index).split("\n").length}`, cls: (cls?.[1] ?? cls?.[2] ?? "").trim() };
}));

const CONTROL = /(?:^|[\s"'`])(btn|input|ui-icon-btn|seg|tag)(?=$|[\s"'`$])/;
/** Size, corner, text-size or colour classes that would make one control differ from the rest. */
const OWN_SHAPE = /(?:^|[\s"'`])!?((?:min-|max-)?h-\S+|p[xytblr]?-\S+|rounded\S*|text-(?:xs|sm|base|lg|xl|\dxl|\[\d\S*)|font-(?:normal|medium|semibold|bold)|bg-\S+|border(?:-\S+)?|leading-\S+)(?=$|[\s"'`$])/;

describe("one look", () => {
  it("buttons, boxes and labels keep the shared size, corners, text and colours", () => {
    const bad = tags("button|a|Link|input|select|span|SubmitButton|Select|AddToList").filter((t) => CONTROL.test(t.cls) && OWN_SHAPE.test(t.cls))
      .map((t) => `${t.where}  ${OWN_SHAPE.exec(t.cls)![1]}  in  ${t.cls.slice(0, 90)}`);
    expect(bad, "Take these classes off; if every button should change, change .btn in globals.css").toEqual([]);
  });

  it("no hand-drawn buttons or boxes", () => {
    const bad = tags("button|a|Link|input|select|SubmitButton").filter((t) => !CONTROL.test(t.cls) && /\brounded\S*/.test(t.cls) && /(?:^|\s)(?:border|bg-\[var\(--(?:accent|surface-1)\)\])(?=\s|$)/.test(t.cls))
      .map((t) => `${t.where}  ${t.cls.slice(0, 90)}`);
    expect(bad, "Use .btn, .input, .ui-icon-btn or .link").toEqual([]);
  });

  it("no retired or small versions of the shared buttons and labels", () => {
    const bad = files.flatMap(({ name, text }) => [...text.matchAll(/["'`\s](btn-(?!primary\b)[a-z]+|chip|rec-tag|lv-(?:btn|chip|mini|action|filter|alert|x))(?=["'`\s])/g)].filter((m) => /className|cls/.test(text.slice(Math.max(0, m.index - 200), m.index))).map((m) => `${name}:${text.slice(0, m.index).split("\n").length}  ${m[1]}`));
    expect(bad).toEqual([]);
  });

  it("every page name is drawn by PageHead, so the top of every page lines up", () => {
    const bad = files.filter(({ name, text }) => name !== "components/ui/PageHead.tsx" && /<h1[^>]*className="page/.test(text)).map((f) => f.name);
    expect(bad).toEqual([]);
  });

  it("text uses the shared sizes", () => {
    const bad = files.flatMap(({ name, text }) => [...text.matchAll(/text-\[\d[\d.]*px\]/g)].map((m) => `${name}:${text.slice(0, m.index).split("\n").length}  ${m[0]}`));
    expect(bad, "Use text-sm (13px), text-xs (12px), text-base (15px) or .kpi-v").toEqual([]);
  });
});
