// Bot score levels (lib/bot-score.ts), safe to import in the browser.
/** A score at or above this is a likely bot and is left out of every number. */
export const BOT_AT = 70;
/** Between this and BOT_AT: maybe a bot. Still counted, but flagged next to the visit. */
export const MAYBE_AT = 40;
export const botLabel = (score: number | null | undefined) =>
  score == null ? null : score >= BOT_AT ? "Likely bot" : score >= MAYBE_AT ? "Maybe a bot" : "Person";
