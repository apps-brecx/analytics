import { BOT_AT, MAYBE_AT, botLabel } from "@/lib/bot-levels";

/**
 * The chance a visit is a bot, next to the visit, with the reasons on hover (and in the visit page's
 * full view). Likely bots (70%+) are left out of every number; "maybe" visits are still counted.
 */
export function BotBadge({ score, why, full = false }: { score: number | null | undefined; why?: string[] | null; full?: boolean }) {
  // Only a real chance of a bot is shown (40%+); a low score would only be noise next to a person's visit.
  if (score == null || score < MAYBE_AT) return null;
  const tone = score >= BOT_AT ? "var(--st-critical)" : score >= MAYBE_AT ? "var(--st-warn)" : "var(--st-good)";
  const label = botLabel(score) ?? "";
  const reasons = (why ?? []).filter(Boolean);
  const title = `${score}% chance this is a bot (${label.toLowerCase()}).${score >= BOT_AT ? " Left out of all numbers." : ""}${reasons.length ? `\n\nWhy:\n• ${reasons.join("\n• ")}` : ""}`;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="chip" title={title} aria-label={title}>
        <span className="dot" style={{ background: tone }} />
        <span className="tabular-nums">Bot {score}%</span>
      </span>
      {full && reasons.length > 0 && <span className="muted text-xs">{label}. {reasons.join(" · ")}</span>}
    </span>
  );
}
