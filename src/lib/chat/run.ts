// One chat turn: stream Claude's answer, run the data tools it asks for, feed
// the results back, repeat until it has answered. Text and progress go out
// through `emit` as they happen.
import Anthropic from "@anthropic-ai/sdk";
import { anthropicKey } from "../connect/creds";
import { systemPrompt } from "./prompt";
import { runTool, TOOL_PARAMS, toolStatus, type ToolCtx } from "./tools";

import type * as Beta from "@anthropic-ai/sdk/resources/beta/messages/messages";
export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "status"; text: string }
  | { type: "done"; usage: Usage; steps: number; timing: Timing }
  | { type: "error"; message: string };
export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
export type Turn = { role: "user" | "assistant"; text: string };
/** Where the time went in one question, for the server log: each model call and each lookup, in milliseconds from the start. */
export type StepTiming = { start: number; firstToken: number | null; firstText: number | null; end: number; speed: Speed; output: number; input: number; cacheRead: number; cacheWrite: number; stop: string; tools: { name: string; ms: number; ok: boolean }[] };
export type Timing = { totalMs: number; firstTextMs: number | null; steps: StepTiming[] };

export const CHAT_MODEL = process.env.AI_CHAT_MODEL || process.env.AI_MODEL || "claude-opus-5-6";
/** The models and effort levels the owner can choose in the panel. Effort sets how long Claude thinks and how many lookups it makes before answering. */
export const MODELS = { opus: "claude-opus-5-6", fable: "claude-fable-5-2" } as const;
/** Fast mode runs on Opus 5.5: the Claude API doesn't offer fast mode for Opus 5.6 (checked 2026-12-21). */
export const FAST_MODEL = "claude-opus-5-5";
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
/** fast = the same model writing up to 2.5x faster, at twice the price per token. Falls back to standard when fast capacity is busy. */
export const SPEEDS = ["fast", "standard"] as const;
export type Speed = (typeof SPEEDS)[number];
// Higher effort thinks longer and looks more up, so it gets more room per call and more rounds.
const MAX_TOKENS: Record<Effort, number> = { low: 16000, medium: 16000, high: 32000, xhigh: 64000, max: 64000 };
const MAX_STEPS: Record<Effort, number> = { low: 12, medium: 12, high: 16, xhigh: 20, max: 20 }; // model calls per question, tool rounds included

/** The slice of the SDK this loop uses, so tests can pass a scripted stand-in. */
export type ChatClient = { beta: { messages: { stream: (body: Beta.BetaMessageStreamParams, opts?: { signal?: AbortSignal; maxRetries?: number }) => {
  on(ev: "text", fn: (delta: string) => void): unknown;
  on(ev: "streamEvent", fn: () => void): unknown;
  finalMessage: () => Promise<Beta.BetaMessage>;
} } } };

let client: { key: string; c: Anthropic } | null = null;
export async function chatClient(): Promise<Anthropic> {
  const key = await anthropicKey();
  if (!key) return (client ??= { key: "", c: new Anthropic() }).c;
  if (client?.key !== key) client = { key, c: new Anthropic({ apiKey: key }) };
  return client.c;
}

/**
 * What to send back as the assistant turn. Normally the content unchanged. After
 * a mid-answer hand-off to a fallback model, thinking and tool calls from before
 * the last hand-off marker must be left out (the marker itself stays in place).
 */
export function echoContent(content: Beta.BetaContentBlock[]): Beta.BetaContentBlockParam[] {
  const cut = content.map((b) => b.type).lastIndexOf("fallback");
  return content.filter((b, i) => i >= cut || !["thinking", "redacted_thinking", "tool_use"].includes(b.type)) as Beta.BetaContentBlockParam[];
}

/** Tool calls that are live: the ones after the last hand-off marker. */
export function liveToolCalls(content: Beta.BetaContentBlock[]): Beta.BetaToolUseBlock[] {
  const cut = content.map((b) => b.type).lastIndexOf("fallback");
  return content.filter((b, i): b is Beta.BetaToolUseBlock => i > cut && b.type === "tool_use");
}

export async function runChat(opts: {
  client: ChatClient; history: Turn[]; question: string; context: string; ctx: ToolCtx;
  emit: (e: ChatEvent) => void; signal?: AbortSignal; model?: string; effort?: Effort; speed?: Speed;
}): Promise<void> {
  const { client, emit, signal } = opts;
  const effort: Effort = opts.effort ?? "medium";
  let speed: Speed = opts.speed ?? "standard";
  const t0 = Date.now(), ms = () => Date.now() - t0;
  const timing: Timing = { totalMs: 0, firstTextMs: null, steps: [] };
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  // Earlier turns go back as plain text; this question carries the page it was asked on.
  const messages: Beta.BetaMessageParam[] = [
    ...opts.history.map((t) => ({ role: t.role, content: t.text })),
    { role: "user" as const, content: `${opts.context}\n\n${opts.question}` },
  ];
  let wroteText = false, jsonRetries = 0, steps = 0;

  try {
    while (true) {
      steps++;
      const last = steps >= MAX_STEPS[effort];
      const step: StepTiming = { start: ms(), firstToken: null, firstText: null, end: 0, speed, output: 0, input: 0, cacheRead: 0, cacheWrite: 0, stop: "", tools: [] };
      const stream = client.beta.messages.stream({
        model: opts.model ?? CHAT_MODEL,
        ...(speed === "fast" ? { speed: "fast" as const } : {}),
        max_tokens: MAX_TOKENS[effort],
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort },
        cache_control: { type: "ephemeral" },
        system: [{ type: "text", text: systemPrompt(), cache_control: { type: "ephemeral" } }],
        tools: TOOL_PARAMS,
        // Out of steps: no more lookups, answer from what is already in hand.
        ...(last ? { tool_choice: { type: "none" as const } } : {}),
        messages,
      // A busy fast lane falls straight back to standard speed instead of waiting out retries.
      }, { signal, ...(speed === "fast" ? { maxRetries: 0 } : {}) });

      let started = false;
      stream.on("streamEvent", () => { step.firstToken ??= ms(); });
      stream.on("text", (delta) => {
        if (!delta) return;
        step.firstText ??= ms();
        timing.firstTextMs ??= step.firstText;
        if (!started && wroteText) emit({ type: "text", text: "\n\n" }); // a new block after a tool round
        started = wroteText = true;
        emit({ type: "text", text: delta });
      });

      let msg: Beta.BetaMessage;
      try {
        msg = await stream.finalMessage();
        jsonRetries = 0;
      } catch (e) {
        // Fast capacity busy (or not offered on this account): ask again at standard speed.
        if (speed === "fast" && !signal?.aborted && fastUnavailable(e)) { speed = "standard"; steps--; continue; }
        // A tool input that could not be parsed, or a dropped connection: ask again. API errors go up.
        if (e instanceof Anthropic.APIError || signal?.aborted || jsonRetries++ >= 2) throw e;
        steps--;
        continue;
      }
      usage.input += msg.usage.input_tokens; usage.output += msg.usage.output_tokens;
      usage.cacheRead += msg.usage.cache_read_input_tokens ?? 0; usage.cacheWrite += msg.usage.cache_creation_input_tokens ?? 0;
      Object.assign(step, { end: ms(), output: msg.usage.output_tokens, input: msg.usage.input_tokens, cacheRead: msg.usage.cache_read_input_tokens ?? 0, cacheWrite: msg.usage.cache_creation_input_tokens ?? 0, stop: msg.stop_reason ?? "" });
      timing.steps.push(step);

      if (msg.stop_reason === "refusal") {
        emit({ type: "text", text: `${wroteText ? "\n\n" : ""}I can't help with that one. Try asking it a different way.` });
        break;
      }
      if (msg.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: echoContent(msg.content) }); continue; }

      const calls = liveToolCalls(msg.content);
      if (!calls.length || last) {
        if (msg.stop_reason === "max_tokens") emit({ type: "text", text: "\n\n(The answer was cut off here because it got too long. Ask me to continue.)" });
        break;
      }
      // A tool input cut off at the token limit can look complete: don't run it.
      if (msg.stop_reason === "max_tokens") throw new Error("The request to look up data was cut off. Please ask again.");

      messages.push({ role: "assistant", content: echoContent(msg.content) });
      for (const c of calls) emit({ type: "status", text: toolStatus(c.name, c.input) });
      const results = await Promise.all(calls.map(async (c) => {
        const at = Date.now(), r = await runTool(c.name, c.input, opts.ctx);
        step.tools.push({ name: c.name, ms: Date.now() - at, ok: r.ok });
        return r;
      }));
      messages.push({
        role: "user",
        content: calls.map((c, i): Beta.BetaToolResultBlockParam => ({ type: "tool_result", tool_use_id: c.id, content: results[i].content, ...(results[i].ok ? {} : { is_error: true }) })),
      });
      emit({ type: "status", text: "Working out the answer" });
    }
    timing.totalMs = ms();
    emit({ type: "done", usage, steps, timing });
  } catch (e) {
    if (signal?.aborted) return;
    emit({ type: "error", message: friendlyError(e) });
  }
}

export function fastUnavailable(e: unknown): boolean {
  if (e instanceof Anthropic.RateLimitError || (e instanceof Anthropic.APIError && (e.status ?? 0) >= 500)) return true;
  return e instanceof Anthropic.APIError && (e.status === 400 || e.status === 403) && /speed|fast/i.test(e.message);
}

export function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return "The Claude API key was rejected. Check the key on the Connections page.";
  if (e instanceof Anthropic.RateLimitError) return "The AI service is busy or the account's usage limit was reached. Try again in a minute.";
  if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) return "The Claude account has run out of credit. Add credit in the Claude Console, then ask again.";
  if (e instanceof Anthropic.APIConnectionError) return "Could not reach the AI service. Try again.";
  if (e instanceof Anthropic.APIError) return `The AI service returned an error (${e.status ?? "unknown"}). Try again.`;
  return e instanceof Error ? e.message.slice(0, 300) : "Something went wrong. Try again.";
}
