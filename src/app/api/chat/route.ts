// The chat panel's endpoint. GET says whether the assistant can be used from
// this browser; POST answers one question as a stream of JSON lines.
//
// The dashboard has no login, and every question costs money on the store's
// Claude account, so only signed-in browsers (see lib/connect/owner.ts) may
// ask, and there is a daily cap on questions.
import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { aiEnabled } from "@/lib/ai";
import { ownerState, requireOwner } from "@/lib/connect/owner";
import { saveConn } from "@/lib/connect/store";
import { getFilters } from "@/lib/filters";
import { pageContext } from "@/lib/chat/prompt";
import { prefetchNumbers } from "@/lib/chat/prefetch";
import { chatClient, EFFORTS, MODELS, runChat, SPEEDS, type ChatEvent, type Usage } from "@/lib/chat/run";
import { todayKey } from "@/lib/tz";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const DAILY_LIMIT = Number(process.env.AI_CHAT_DAILY_LIMIT) || 200;
const USAGE_KEY = "chat_usage";
type Day = { day: string; questions: number; input: number; output: number };

const Pick = z.object({ kind: z.enum(["card", "chart", "table", "row", "section", "text"]), label: z.string().max(300), text: z.string().max(6000) });
const Body = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(20_000) })).min(1).max(60),
  model: z.enum(Object.keys(MODELS) as [keyof typeof MODELS]).optional(),
  effort: z.enum(EFFORTS).optional(),
  speed: z.enum(SPEEDS).optional(),
  page: z.object({ path: z.string().max(300).optional(), search: z.string().max(2000).optional(), title: z.string().max(300).optional(), text: z.string().max(60_000).optional(), selected: z.string().max(6000).optional(), picked: z.array(Pick).max(8).optional() }).default({}),
});

async function usageToday(): Promise<Day> {
  const row = await prisma.setting.findUnique({ where: { key: USAGE_KEY } });
  const v = row?.value as Day | undefined;
  return v && v.day === todayKey() ? v : { day: todayKey(), questions: 0, input: 0, output: 0 };
}
async function addUsage(add: { questions?: number; usage?: Usage }) {
  const d = await usageToday(), u = add.usage;
  const value: Day = { day: d.day, questions: d.questions + (add.questions ?? 0), input: d.input + (u ? u.input + u.cacheRead + u.cacheWrite : 0), output: d.output + (u?.output ?? 0) };
  await prisma.setting.upsert({ where: { key: USAGE_KEY }, create: { key: USAGE_KEY, value }, update: { value } });
}

async function state() {
  const [owner, enabled, used] = await Promise.all([ownerState(), aiEnabled(), usageToday()]);
  return { owner: owner.isOwner, enabled, left: Math.max(0, DAILY_LIMIT - used.questions), limit: DAILY_LIMIT };
}

export async function GET() {
  return NextResponse.json(await state(), { headers: { "cache-control": "no-store" } });
}

/** Same site only: a page on another site must not be able to spend the owner's questions or swap the key. */
function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return !origin || !host || new URL(origin).host === host;
}

/** Save the Claude API key from the panel (owner only). It is tried first and kept only if Claude accepts it. */
export async function PUT(req: Request) {
  if (!sameSite(req)) return NextResponse.json({ message: "Wrong origin." }, { status: 403 });
  const key = String((await req.json().catch(() => ({})))?.key ?? "").trim();
  if (!/^sk-ant-[\w-]{20,}$/.test(key)) return NextResponse.json({ message: "That doesn't look like a Claude API key. It starts with sk-ant-." }, { status: 400 });
  if (!(await ownerState()).isOwner) return NextResponse.json({ message: "Sign in with the dashboard password first." }, { status: 403 });
  try {
    await new Anthropic({ apiKey: key, maxRetries: 1 }).models.list({ limit: 1 });
  } catch (e) {
    const rejected = e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError;
    return NextResponse.json({ message: rejected ? "Claude did not accept that key. Copy it again and paste the whole thing." : "Could not reach Claude to check the key. Try again in a moment." }, { status: rejected ? 400 : 502 });
  }
  try { await requireOwner(); } catch (e) { return NextResponse.json({ message: (e as Error).message }, { status: 403 }); }
  await saveConn("anthropic", { secrets: { apiKey: key }, meta: { connectedAt: new Date().toISOString(), check: { ok: true, at: new Date().toISOString(), message: "Working" } } });
  return NextResponse.json(await state());
}

export async function POST(req: Request) {
  if (!sameSite(req)) return NextResponse.json({ error: "Wrong origin." }, { status: 403 });

  const s = await state();
  if (!s.owner) return NextResponse.json({ error: "owner", message: "Sign in with the dashboard password to ask questions." }, { status: 403 });
  if (!s.enabled) return NextResponse.json({ error: "no_key", message: "The assistant needs a Claude API key before it can answer." }, { status: 409 });
  if (s.left <= 0) return NextResponse.json({ error: "limit", message: `Today's limit of ${s.limit} questions is used up. It resets at midnight.` }, { status: 429 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const turns = parsed.data.messages.filter((m) => m.text.trim());
  const question = turns.at(-1);
  if (!question || question.role !== "user") return NextResponse.json({ error: "Bad request." }, { status: 400 });
  // Keep the last stretch of the conversation, starting on a user turn.
  let history = turns.slice(0, -1).slice(-24).map((m) => ({ role: m.role, text: m.text.slice(0, 12_000) }));
  while (history.length && history[0].role !== "user") history = history.slice(1);

  const page = parsed.data.page;
  const filters = await getFilters(Object.fromEntries(new URLSearchParams(page.search ?? "")));
  const client = await chatClient();
  await addUsage({ questions: 1 }); // counted when asked, so stopping early doesn't dodge the cap

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (e: ChatEvent) => {
        if (!open) return;
        try { controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`)); } catch { open = false; }
        if (e.type === "done") {
          addUsage({ usage: e.usage }).catch(() => {});
          // One line per question in the server log: where the time went (no question text, no data).
          const t = e.timing;
          console.log(`[chat] ${JSON.stringify({ model: parsed.data.model ?? "opus", effort: parsed.data.effort ?? "medium", speed: parsed.data.speed ?? "standard", path: page.path, prefetchMs, prefetched: Boolean(numbers), firstTextMs: t.firstTextMs, totalMs: t.totalMs, usage: e.usage,
            steps: t.steps.map((s) => ({ ms: s.end - s.start, firstToken: s.firstToken == null ? null : s.firstToken - s.start, firstText: s.firstText == null ? null : s.firstText - s.start, out: s.output, in: s.input, cacheRead: s.cacheRead, cacheWrite: s.cacheWrite, speed: s.speed, stop: s.stop, tools: s.tools })) })}`);
        }
      };
      // The page's own numbers go in with the question, so most answers need no lookup round first.
      emit({ type: "status", text: page.picked?.length ? "Looking at what you picked" : "Reading the page" });
      const at = Date.now(), numbers = await prefetchNumbers(filters), prefetchMs = Date.now() - at;
      await runChat({ client, history, question: question.text.slice(0, 4000), context: [pageContext(page, filters), numbers].filter(Boolean).join("\n"), ctx: { filters }, emit, signal: req.signal,
        model: parsed.data.model ? MODELS[parsed.data.model] : undefined, effort: parsed.data.effort, speed: parsed.data.speed });
      open = false;
      try { controller.close(); } catch { /* the browser went away */ }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
