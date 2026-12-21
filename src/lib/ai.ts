// Claude-powered explanations: the daily "what happened and why" digest and
// free-form questions about the store's numbers. Only aggregated numbers are
// sent (no customer names, emails or addresses).
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { anthropicKey } from "./connect/creds";
import { unusable, withSchemaRetry } from "./structured";

const MODEL = process.env.AI_MODEL || "claude-opus-5-6";
let client: { key: string; c: Anthropic } | null = null;
async function ai() {
  const key = await anthropicKey();
  if (!key) return (client ??= { key: "", c: new Anthropic() }).c; // ANTHROPIC_AUTH_TOKEN etc.
  if (client?.key !== key) client = { key, c: new Anthropic({ apiKey: key }) };
  return client.c;
}

export const aiEnabled = async () => Boolean((await anthropicKey()) || process.env.ANTHROPIC_AUTH_TOKEN);

const SYSTEM = `You are the analyst inside Syruvia's own analytics dashboard. Syruvia sells flavored syrups (regular and sugar free), bundles and pumps on its Shopify store (syruvia.com), with Meta, Google Ads, TikTok and Klaviyo email/SMS as marketing.

You get aggregated numbers from the dashboard's database. Explain what changed and the most likely reasons, using only the numbers provided. When the data can't tell two explanations apart, say which check would settle it. Be specific: name the segment, step, page, product, ad or search. Put the biggest money impact first. Write plainly for a busy store owner: short sentences, no jargon, no hedging filler. Money is USD. Attribution numbers come from the store's own "House" model, which can differ from what ad platforms claim.`;

const DigestItem = z.object({
  title: z.string().describe("One line naming what happened, e.g. 'Mobile checkouts fell 40% at the shipping step'"),
  metric: z.string().nullable().describe("The finding's metric key from the input when it explains one, else null"),
  severity: z.enum(["high", "medium", "low"]),
  good: z.boolean().describe("true if this is good news"),
  what: z.string().describe("What the numbers show, with the numbers"),
  why: z.string().describe("The most likely reason, and how sure we can be"),
  action: z.string().describe("The one thing to do next"),
  impactUsdPerWeek: z.number().nullable().describe("Rough weekly sales at stake, null if it can't be estimated"),
});
const Digest = z.object({
  headline: z.string().describe("One sentence for the day"),
  summary: z.string().describe("Two or three sentences: how the day went and what matters most"),
  items: z.array(DigestItem).describe("Up to 6 items, most important first"),
});
export type DigestT = z.infer<typeof Digest>;

export async function explainDay(context: Record<string, unknown>): Promise<DigestT> {
  const client = await ai();
  const msg = await withSchemaRetry(() => client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "high", format: betaZodOutputFormat(Digest) },
    system: SYSTEM,
    messages: [{
      role: "user",
      content: `Here is yesterday (${context.day}) for the store. "findings" are statistically unusual moves versus the previous 28 days (z = how unusual; |z| above 2.5 is rare). The other fields are the last 7 days for context.\n\nWrite the daily digest: explain the findings that matter, and also call out the biggest ongoing leaks even if nothing moved.\n\n${JSON.stringify(context)}`,
    }],
  }));
  if (unusable(msg) || !msg.parsed_output) {
    return { headline: "No AI summary today", summary: "The analyst could not produce a summary for this day. The anomalies below are still listed.", items: [] };
  }
  return msg.parsed_output;
}

export async function askAnalyst(question: string, snapshot: Record<string, unknown>): Promise<string> {
  const msg = await (await ai()).beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium" },
    system: `${SYSTEM}\n\nAnswer the owner's question from the snapshot. If the snapshot doesn't hold what's needed, say what's missing and which dashboard page shows it. Keep it under 250 words. Use short paragraphs or a few bullets, no tables, no headings.`,
    messages: [{ role: "user", content: `Snapshot (${snapshot.range ? JSON.stringify(snapshot.range) : ""}):\n${JSON.stringify(snapshot)}\n\nQuestion: ${question}` }],
  });
  if (msg.stop_reason === "refusal") return "The analyst declined to answer that one. Try rephrasing the question.";
  return msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
}
