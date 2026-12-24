import type { Tone } from "@/lib/overview";

const COLOR: Record<Tone, string> = { good: "var(--st-good)", warn: "var(--st-warn)", bad: "var(--st-critical)", none: "var(--border-strong)" };
const WORD: Record<Tone, string> = { good: "Good", warn: "Watch", bad: "Needs work", none: "" };

/** A status dot; its meaning is on hover and read out. */
export function Dot({ tone }: { tone: Tone }) {
  return <i className="ov-dot" style={{ background: COLOR[tone] }} {...(WORD[tone] ? { title: WORD[tone], role: "img", "aria-label": WORD[tone] } : { "aria-hidden": true })} />;
}

/** One plain sentence above a section's numbers; **words** in stars are bold. */
export function Say({ text }: { text: string }) {
  return <p className="ov-say">{text.split("**").map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))}</p>;
}
