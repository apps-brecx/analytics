// Finding the piece of a page the owner points at (a number card, a chart, a
// table, one table row, a whole section) and turning it into text the
// assistant can read. Works from the page's markup alone, so every page gets
// it without any per-page code: a `.card` is a card, a `tbody tr` is a row.
// A page can also mark any element with data-ask="Label" to make it pickable.

export type PickKind = "card" | "chart" | "table" | "row" | "section" | "text";
export type Pick = { id: string; kind: PickKind; label: string; text: string };
export type Target = { el: HTMLElement; kind: Exclude<PickKind, "text"> };

export const MAX_PICKS = 6;
const UI = "[data-ask-ui]"; // the assistant's own panel and buttons are never targets

const clean = (s: string | null | undefined) => (s ?? "").replace(/ /g, " ").replace(/ⓘ/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
const oneLine = (s: string | null | undefined, max = 80) => clean(s).replace(/\s*\n\s*/g, " ").slice(0, max);

function cardKind(el: HTMLElement): Target["kind"] {
  if (el.querySelector(".card")) return "section"; // a panel holding a strip of number cards
  if (el.querySelector("table")) return "table";
  if (el.querySelector(".recharts-wrapper, svg[role=img], canvas") || [...el.querySelectorAll("svg")].some((s) => s.clientHeight > 80)) return "chart";
  return "card";
}

/** The pickable pieces under an element: the table row (if any) and the card or section around it. */
export function targetsAt(node: EventTarget | null): { row: Target | null; block: Target | null } {
  const el = node instanceof Element ? node : null;
  const none = { row: null, block: null };
  if (!el || el.closest(UI)) return none;
  const main = el.closest("main");
  if (!main) return none;
  const tr = el.closest("tbody tr") as HTMLElement | null;
  const row = tr && tr.children.length > 1 && !tr.querySelector("td[colspan]") ? ({ el: tr, kind: "row" } as Target) : null;
  const marked = el.closest("[data-ask]") as HTMLElement | null;
  const card = el.closest(".card") as HTMLElement | null;
  // A section: a <section> (that isn't itself a card) with a heading, or the block a bare heading sits in.
  const sec = el.closest("section:not(.card)") as HTMLElement | null;
  const heading = el.closest("h2.section") as HTMLElement | null;
  const wrap = sec && sec.querySelector("h2, h3") ? sec : heading && !heading.closest(".card") ? heading.parentElement : null;
  const section = wrap && wrap !== main && main.contains(wrap) ? wrap : null;
  const block: Target | null = marked && (!card || card.contains(marked)) ? { el: marked, kind: cardKind(marked) }
    : card ? { el: card, kind: cardKind(card) }
    : section ? { el: section as HTMLElement, kind: "section" } : null;
  return { row, block };
}

/** The innermost pickable piece: a row when the pointer is on one, otherwise the card or section. */
export function targetAt(node: EventTarget | null): Target | null {
  const t = targetsAt(node);
  return t.row ?? t.block;
}

function headingOf(el: HTMLElement): string {
  const own = el.getAttribute("data-ask") || el.querySelector("h2, h3, h1")?.textContent;
  if (clean(own)) return oneLine(own);
  // A number card inside a titled panel takes the panel's title.
  const panel = el.parentElement?.closest(".card, [data-ask]");
  if (panel) { const t = panel.getAttribute("data-ask") || panel.querySelector("h2, h3")?.textContent; if (clean(t)) return oneLine(t); }
  // Sections on the Summary page put their heading just before the grid of cards.
  for (let p: Element | null = el.previousElementSibling; p; p = p.previousElementSibling) if (/^H[1-4]$/.test(p.tagName)) return oneLine(p.textContent);
  return "";
}

function rowText(tr: HTMLElement): { first: string; pairs: string } {
  const table = tr.closest("table");
  const heads = [...(table?.querySelectorAll("thead th") ?? [])].map((th) => oneLine(th.textContent, 60));
  const cells = [...tr.children].map((td) => oneLine((td as HTMLElement).innerText ?? td.textContent, 200));
  const pairs = cells.map((c, i) => (c ? `${heads[i] || `Column ${i + 1}`}: ${c}` : "")).filter(Boolean).join("\n");
  return { first: cells.find(Boolean) ?? "Row", pairs };
}

let seq = 0;

/** Describe a picked piece: a short label for the chip, and its content as text. */
export function describe(t: Target): Pick {
  const { el, kind } = t;
  const id = `p${Date.now().toString(36)}${seq++}`;
  const page = oneLine(document.querySelector("main h1")?.textContent, 60);
  if (kind === "row") {
    const card = el.closest(".card, [data-ask]") as HTMLElement | null;
    const title = card ? headingOf(card) : "";
    const { first, pairs } = rowText(el);
    return { id, kind, label: oneLine(first, 70), text: clean(`One row of the table "${title || page}":\n${pairs}`).slice(0, 3000) };
  }
  const body = clean(el.innerText);
  if (kind === "card") {
    const label = oneLine(body.split("\n")[0], 60) || "Card";
    const formula = clean(el.getAttribute("title"));
    return { id, kind, label, text: clean(`Number card "${label}"${headingOf(el) && headingOf(el) !== label ? ` in the section "${headingOf(el)}"` : ""}:\n${body}${formula && !body.includes(formula) ? `\nHow it is calculated: ${formula}` : ""}`).slice(0, 3000) };
  }
  const title = headingOf(el) || oneLine(body.split("\n")[0], 60) || page;
  if (kind === "chart") return { id, kind, label: title, text: clean(`Chart "${title}". The plotted values are not in this text (look them up); what is written on it:\n${body}`).slice(0, 2000) };
  if (kind === "section") return { id, kind, label: `${title} section`, text: clean(`The whole "${title}" section of the page:\n${body}`).slice(0, 5000) };
  return { id, kind, label: title, text: clean(`Table "${title}":\n${body}`).slice(0, 5000) };
}

/** What a highlighted piece of page text becomes. */
export function textPick(text: string): Pick {
  const t = clean(text).replace(/\s+/g, " ").slice(0, 1500);
  return { id: "text", kind: "text", label: t.length > 60 ? `${t.slice(0, 57)}…` : t, text: `Highlighted text on the page:\n${t}` };
}

/** Three ready-made questions for what is picked, named after it. */
export function deepDives(picks: Pick[]): string[] {
  if (!picks.length) return [];
  if (picks.length > 1) return ["Compare these", "How are these connected?", "Which of these matters most right now?"];
  const { kind, label } = picks[0];
  const n = label.length > 40 ? `this ${kind === "text" ? "part" : kind}` : label;
  switch (kind) {
    case "card": return [`Why did ${n} change?`, `What is driving ${n}?`, `How is ${n} calculated, and is it right?`];
    case "row": return [`Tell me about ${n}`, `Why is ${n} doing this?`, `How does ${n} compare with the other rows?`];
    case "chart": return ["What is this chart telling me?", "What explains the peaks and dips?", "Break it down further"];
    case "table": return [`What stands out in ${n}?`, "What should I do about it?", "Dig into the biggest row"];
    case "section": return [`Walk me through ${n}`, "What changed here, and why?", "What needs my attention here?"];
    default: return ["What does this mean?", "Why is it like this?", "Dig deeper into this"];
  }
}
