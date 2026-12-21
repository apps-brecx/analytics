// One breakdown across several recorded visits: what they have in common, the main reasons people
// didn't buy, and what to fix first. Picked by hand on Recordings or a saved list; runs only on request.
// Each visit goes in as its own saved breakdown when there is one (cheap), otherwise as a shorter
// version of the single-visit data (shorter recording account and step list, no store-wide comparison).
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { channelLabel } from "../channels";
import { unusable, withSchemaRetry } from "../structured";
import { chatClient, friendlyError } from "../chat/run";
import { prisma } from "../db";
import { FUNNEL } from "../events";
import { STORE_TZ } from "../tz";
import { ANALYSIS_MODEL, DATA_GUIDE, PLAIN_RULES, costOf, getAnalysis, visitDossier } from "./analysis";
import { dur, outcomeOf, OUTCOME } from "./common";

/** Most visits one breakdown takes: about 30 cents at the top. */
export const GROUP_MAX = 20;
export const GROUP_MIN = 2;
const PER_VISIT_CHARS = 9_000;

/** Rough cost in dollars, shown before a run (real cost is saved after). */
export const groupCostEstimate = (n: number) => 0.06 + 0.012 * n;

const Reason = z.object({
  text: z.string().describe("Two or three complete, plain sentences: the reason or problem, the facts behind it, and why it matters to the store."),
  kind: z.enum(["problem", "good", "note"]).describe("problem = something that got in their way; good = something that worked; note = useful background"),
  visits: z.array(z.number()).describe("The numbers of the visits where this happened (VISIT 1 = 1)."),
});
export const GroupReport = z.object({
  story: z.string().describe("Two short paragraphs separated by a blank line. First: what these visits have in common and the main reasons people didn't buy, said up front, with how many of the visits each reason covers. Second: anything that stands out, such as one problem that keeps coming back, or visits that were simply people looking."),
  reasons: z.array(Reason).describe("2 to 5 common reasons or problems, the most common or most costly first. Each names the visits it applies to."),
  fix: z.string().nullable().describe("What the store should fix first and why, in one or two plain sentences. null if nothing went wrong on the store's side."),
  visits: z.array(z.object({ n: z.number(), line: z.string().describe("One plain sentence: what this shopper did and the most likely reason they did or didn't buy.") })).describe("One line for every visit, in order."),
});
export type GroupReportT = z.infer<typeof GroupReport>;

export type GroupVisit = { n: number; id: string; startedAt: Date; device: string | null; channel: string; outcome: string; engagedMs: number };
export type GroupRow = { id: string; status: "running" | "done" | "failed"; createdAt: Date; updatedAt: Date; sessionIds: string[]; listId: string | null; requestedBy: string | null; report: GroupReportT | null; costUsd: number | null; error: string | null; visits: GroupVisit[] };

const when = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
const stepName = (step: number) => [...FUNNEL].reverse().find((f) => step >= f.step)?.label ?? "Visited";

async function visitsOf(ids: string[]): Promise<GroupVisit[]> {
  const rows = await prisma.webSession.findMany({ where: { id: { in: ids } }, select: { id: true, startedAt: true, device: true, channel: true, maxStep: true, orderId: true, engagedMs: true, pageviews: true } });
  const by = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id, i) => {
    const r = by.get(id);
    return r ? [{ n: i + 1, id, startedAt: r.startedAt, device: r.device, channel: r.channel, outcome: OUTCOME[outcomeOf(r as Parameters<typeof outcomeOf>[0])].label, engagedMs: r.engagedMs }] : [];
  });
}

export async function getGroup(id: string): Promise<GroupRow | null> {
  const g = await prisma.visitGroupAnalysis.findUnique({ where: { id } });
  if (!g) return null;
  return { id: g.id, status: g.status as GroupRow["status"], createdAt: g.createdAt, updatedAt: g.updatedAt, sessionIds: g.sessionIds, listId: g.listId, requestedBy: g.requestedBy, report: (g.report as GroupReportT | null) ?? null, costUsd: g.costUsd == null ? null : Number(g.costUsd), error: g.error, visits: await visitsOf(g.sessionIds) };
}

/** The latest group breakdown made from a saved list, for a link on the list page. */
export async function lastGroupForList(listId: string) {
  return prisma.visitGroupAnalysis.findFirst({ where: { listId, status: "done" }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true, sessionIds: true } });
}

/** One visit, written out for the group breakdown. */
async function visitBlock(n: number, id: string): Promise<string | null> {
  const s = await prisma.webSession.findUnique({ where: { id }, select: { startedAt: true, endedAt: true, device: true, channel: true, maxStep: true, orderId: true, engagedMs: true, pageviews: true, revenue: true } });
  if (!s) return null;
  const head = `## VISIT ${n}\nStarted ${when(s.startedAt)} on ${s.device ?? "an unknown device"}, came from ${channelLabel(s.channel)}, ${dur(s.engagedMs)} active, ${s.pageviews} pages. Furthest step: ${stepName(s.maxStep)}. Result: ${OUTCOME[outcomeOf(s as Parameters<typeof outcomeOf>[0])].label}.`;
  const saved = await getAnalysis(id);
  if (saved?.status === "done" && saved.report) {
    const r = saved.report;
    return `${head}\nA breakdown was already written for this visit:\n${r.story}\n${r.points.map((p) => `- (${p.kind}) ${p.text}`).join("\n")}${r.fix ? `\nWhat to do: ${r.fix}` : ""}`;
  }
  const d = await visitDossier(id, { compact: true });
  if (!d) return head;
  const text = d.text.length > PER_VISIT_CHARS ? `${d.text.slice(0, PER_VISIT_CHARS)}\n(rest left out)` : d.text;
  return `${head}\n${text.replace(/^## /gm, "### ")}`;
}

const SYSTEM = `You review several visits to Syruvia's online store (syruvia.com, a Shopify store selling flavored syrups, regular and sugar free, plus bundles and pumps) for the owners, who picked these visits by hand. Look across all of them and explain what they have in common: the main reasons people didn't buy, problems that keep coming back, and what to fix first.

Each visit comes as VISIT 1, VISIT 2 and so on. Some come as a breakdown that was already written for that visit; trust it. The others come as the raw data, in these parts:
${DATA_GUIDE}

Your main job is to find the patterns. Group visits by the real reason they didn't buy (a broken button, shipping cost, a code that didn't work, leaving at checkout, just looking...), say how many of the visits each reason covers, and name the visits by number. A reason that shows up once can still matter if it clearly cost a sale, but say it was one visit. When most visits are just people looking, say so plainly instead of inventing a problem. When a reason is a guess, say so once.

How to write: imagine a store manager explaining to the owner out loud what they saw after watching these visits. Use full, natural sentences with all the small connecting words left in, and everyday words. Start with the main reasons people left, then the details, then what to fix first. Aim for about 250 to 350 words in the story and reasons, plus one short line per visit.

${PLAIN_RULES}`;

/** Starts a group breakdown and returns its id at once; the work carries on in the background. */
export async function startGroup(ids: string[], opts: { listId?: string | null; requestedBy?: string | null } = {}): Promise<string> {
  const g = await prisma.visitGroupAnalysis.create({ data: { status: "running", sessionIds: ids, listId: opts.listId ?? null, requestedBy: opts.requestedBy ?? null, model: ANALYSIS_MODEL } });
  void runGroup(g.id, ids);
  return g.id;
}

async function runGroup(id: string, ids: string[]) {
  const t0 = Date.now();
  try {
    const blocks: string[] = [];
    for (let i = 0; i < ids.length; i += 4) { // a few at a time: each one reads its recording from the database
      const part = await Promise.all(ids.slice(i, i + 4).map((sid, j) => visitBlock(i + j + 1, sid).catch(() => null)));
      blocks.push(...part.filter((b): b is string => Boolean(b)));
    }
    if (blocks.length < GROUP_MIN) throw new Error("Not enough of these visits could be read.");
    const client = await chatClient();
    const msg = await withSchemaRetry(() => client.beta.messages.parse({
      model: ANALYSIS_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(GroupReport) },
      system: SYSTEM,
      messages: [{ role: "user", content: `Here are ${blocks.length} visits. Write the breakdown across all of them.\n\n${blocks.join("\n\n")}` }],
    }));
    const cost = costOf(ANALYSIS_MODEL, "standard", msg.usage);
    console.log(`[visit-group-analysis] ${JSON.stringify({ id, visits: blocks.length, ms: Date.now() - t0, stop: msg.stop_reason, input: msg.usage.input_tokens, output: msg.usage.output_tokens, cost: Number(cost.toFixed(4)) })}`);
    const ok = !unusable(msg) && msg.parsed_output;
    await prisma.visitGroupAnalysis.update({ where: { id }, data: ok
      ? { status: "done", report: msg.parsed_output as unknown as Prisma.InputJsonValue, inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens, costUsd: cost, error: null }
      : { status: "failed", error: msg.stop_reason === "max_tokens" ? "The breakdown got too long and was cut off. Try fewer visits." : "Claude could not write a breakdown for these visits.", inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens, costUsd: cost } });
  } catch (e) {
    console.error("visit group analysis", e);
    await prisma.visitGroupAnalysis.update({ where: { id }, data: { status: "failed", error: e instanceof Error && e.message.startsWith("Not enough") ? e.message : friendlyError(e) } }).catch(() => {});
  }
}
