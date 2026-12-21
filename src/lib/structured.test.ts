import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { unusable, withSchemaRetry } from "./structured";

describe("withSchemaRetry", () => {
  it("asks once more after a reply that missed the schema", async () => {
    const replies = [{ stop_reason: "schema_enforcement_failed", parsed_output: null }, { stop_reason: "end_turn", parsed_output: { ok: 1 } }];
    let calls = 0;
    const msg = await withSchemaRetry(async () => replies[calls++]);
    expect(calls).toBe(2);
    expect(unusable(msg)).toBe(false);
  });
  it("asks once more when the text doesn't parse, but not after an API error", async () => {
    let calls = 0;
    const msg = await withSchemaRetry(async () => { if (calls++ === 0) throw new Anthropic.AnthropicError("Failed to parse structured output"); return { stop_reason: "end_turn" }; });
    expect(calls).toBe(2);
    expect(msg.stop_reason).toBe("end_turn");
    let apiCalls = 0;
    await expect(withSchemaRetry(async () => { apiCalls++; throw new Anthropic.APIError(400, undefined, "bad", undefined); })).rejects.toThrow();
    expect(apiCalls).toBe(1);
  });
  it("gives up after two misses and reports the reply as unusable", async () => {
    let calls = 0;
    const msg = await withSchemaRetry(async () => { calls++; return { stop_reason: "schema_enforcement_failed", parsed_output: { half: true } }; });
    expect(calls).toBe(2);
    expect(unusable(msg)).toBe(true);
  });
});
