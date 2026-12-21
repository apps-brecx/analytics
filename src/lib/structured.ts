// Structured replies (a JSON report that must match a schema) from Claude Opus 5.6.
import Anthropic from "@anthropic-ai/sdk";

/**
 * Opus 5.6 can end a structured reply with stop_reason "schema_enforcement_failed",
 * or with text that doesn't parse. Such a reply can't be used, and asking again
 * usually works, so it is thrown away and asked for once more. API errors go up as before.
 */
export async function withSchemaRetry<T extends { stop_reason: string | null }>(call: () => Promise<T>, tries = 2): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      const msg = await call();
      if (msg.stop_reason !== "schema_enforcement_failed" || i >= tries) return msg;
    } catch (e) {
      if (e instanceof Anthropic.APIError || !(e instanceof Anthropic.AnthropicError) || i >= tries) throw e;
    }
  }
}

/** True when a structured reply can't be used: declined, cut off before matching the schema, or nothing parsed. */
export const unusable = (msg: { stop_reason: string | null; parsed_output?: unknown }) =>
  msg.stop_reason === "refusal" || msg.stop_reason === "schema_enforcement_failed" || !msg.parsed_output;
