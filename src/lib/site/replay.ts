// Session recordings: storing the chunks the recorder sends, reading them back
// for the player, and keeping storage inside a fixed budget.
import { gunzipSync, gzipSync } from "node:zlib";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { cleanText } from "../clean";
import { HideTyped, isAccountPath } from "./record-privacy";

/** Recordings of people are kept forever; the database disk grows by itself (storageAutoscalingEnabled in render.yaml). */
export type ReplayConfig = { enabled: boolean };
export const REPLAY_DEFAULTS: ReplayConfig = { enabled: true };
const KEY = "replay_config";
const SESSION_CAP = 20_000_000; // compressed bytes kept per session
export const CHUNK_MAX = 1_500_000;

let cached: { at: number; cfg: ReplayConfig } | null = null;
export async function replayConfig(): Promise<ReplayConfig> {
  if (cached && Date.now() - cached.at < 60_000) return cached.cfg;
  let cfg = REPLAY_DEFAULTS;
  try {
    const s = await prisma.setting.findUnique({ where: { key: KEY } });
    if (s?.value && typeof s.value === "object") cfg = { ...REPLAY_DEFAULTS, ...(s.value as Partial<ReplayConfig>) };
  } catch { /* keep defaults */ }
  cached = { at: Date.now(), cfg };
  return cfg;
}
export async function saveReplayConfig(patch: Partial<ReplayConfig>) {
  const cfg = { ...(await replayConfig()), ...patch };
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: cfg }, update: { value: cfg } });
  cached = { at: Date.now(), cfg };
  return cfg;
}

const ID = /^[A-Za-z0-9_-]{8,64}$/;
export type ChunkMeta = { s: string; v: string; page: number; seq: number; gz: boolean; ts: number; vw: number | null; vh: number | null; path: string | null };

export function parseChunkMeta(q: URLSearchParams): ChunkMeta | null {
  const s = q.get("s") ?? "", v = q.get("v") ?? "";
  const page = Number(q.get("p")), seq = Number(q.get("n")), ts = Number(q.get("t"));
  if (!ID.test(s) || !ID.test(v) || !Number.isInteger(page) || page < 1 || page > 500 || !Number.isInteger(seq) || seq < 0 || seq > 2000) return null;
  const dim = (k: string) => { const n = Number(q.get(k)); return Number.isFinite(n) && n > 0 && n < 20000 ? Math.round(n) : null; };
  const path = q.get("path");
  return { s, v, page, seq, gz: q.get("gz") === "1", ts: Number.isFinite(ts) ? ts : 0, vw: dim("w"), vh: dim("h"), path: path && path.startsWith("/") ? cleanText(path.slice(0, 300)) : null };
}

/** Store one chunk. Returns false when it was refused (bad data, or the session is over its cap). */
export async function saveChunk(m: ChunkMeta, body: Buffer): Promise<boolean> {
  if (!body.length || body.length > CHUNK_MAX) return false;
  let data: Buffer;
  if (m.gz) {
    if (body[0] !== 0x1f || body[1] !== 0x8b) return false;
    data = body;
  } else {
    if (body[0] !== 0x5b) return false; // must be a JSON array
    data = gzipSync(body);
  }
  const now = Date.now();
  const ts = new Date(Math.abs(m.ts - now) < 600_000 ? m.ts : now);
  const ok = await prisma.$queryRaw<{ bytes: number }[]>`
    INSERT INTO "Replay" ("sessionId", "visitorId", "startedAt", "lastAt", bytes, chunks, pages)
    VALUES (${m.s}, ${m.v}, ${ts}, ${ts}, ${data.length}, 1, ${m.page})
    ON CONFLICT ("sessionId") DO UPDATE SET bytes = "Replay".bytes + EXCLUDED.bytes, chunks = "Replay".chunks + 1,
      "lastAt" = GREATEST("Replay"."lastAt", EXCLUDED."lastAt"), "startedAt" = LEAST("Replay"."startedAt", EXCLUDED."startedAt"), pages = GREATEST("Replay".pages, EXCLUDED.pages)
    WHERE "Replay".bytes < ${SESSION_CAP}
    RETURNING bytes`;
  if (!ok.length) return false;
  await prisma.$executeRaw`
    INSERT INTO "ReplayChunk" ("sessionId", page, seq, ts, path, vw, vh, bytes, data)
    VALUES (${m.s}, ${m.page}, ${m.seq}, ${ts}, ${m.path}, ${m.vw}, ${m.vh}, ${data.length}, ${data})
    ON CONFLICT ("sessionId", page, seq) DO NOTHING`;
  return true;
}

/** The same chunks with typed text starred and account pages left out: for anything that is not the owner's player. */
export function hideTypedChunks<T extends { page?: number; path?: string | null; data: Buffer | Uint8Array }>(chunks: T[]): T[] {
  const hide = new HideTyped();
  let page: number | undefined;
  return chunks.filter((c) => !isAccountPath(c.path)).map((c) => {
    if (c.page !== page) { page = c.page; hide.reset(); }
    return { ...c, data: gzipSync(JSON.stringify(hide.apply(readEvents(c.data).sort((a, b) => a.timestamp - b.timestamp))), { level: 1 }) };
  });
}

/** Text of a JSON array holding every recorded event of a session, in order. `hideTyped` for readers outside the dashboard. */
export async function sessionEventsJson(sessionId: string, opts: { hideTyped?: boolean } = {}): Promise<string | null> {
  const chunks = await prisma.replayChunk.findMany({ where: { sessionId }, orderBy: [{ page: "asc" }, { seq: "asc" }], select: { page: true, seq: true, ts: true, path: true, vw: true, vh: true, data: true } });
  if (!chunks.length) return null;
  return joinPages(opts.hideTyped ? hideTypedChunks(chunks) : chunks);
}

export type StoredChunk = { page: number; seq: number; ts: Date; path: string | null; vw: number | null; vh: number | null; data: Buffer | Uint8Array };

/**
 * Joins a session's chunks page by page. A page's recording starts with a full copy of the page (chunk 0)
 * and the rest only describes changes to it. If that copy never arrived, those changes played on top of
 * the previous page and the video showed the wrong page while the steps said something else. Now:
 * - the recorder sends the copy again if it is lost, so it can arrive in a later chunk: the page plays
 *   from that copy on;
 * - whatever comes before a copy shows as a plain "No video for this page" card for that stretch.
 * Returns null when no page at all was captured.
 */
export function joinPages(chunks: StoredChunk[]): string | null {
  const parts: string[] = [];
  let captured = 0;
  for (let i = 0; i < chunks.length; ) {
    let j = i;
    while (j < chunks.length && chunks[j].page === chunks[i].page) j++;
    const page = chunks.slice(i, j);
    const later = j < chunks.length;
    i = j;
    if (page[0].seq === 0) {
      captured++;
      const t = joinChunks(page.map((c) => c.data));
      if (t.length > 2) parts.push(t.slice(1, -1));
      continue;
    }
    // No first copy: read the page's events to find a copy sent again later.
    const c = page[0];
    const evs = page.flatMap((p) => readEvents(p.data)).sort((a, b) => a.timestamp - b.timestamp);
    const k = evs.findIndex((e) => e.type === 2);
    const start = c.ts.getTime();
    if (k < 0) {
      const end = Math.max(start, ...evs.map((e) => e.timestamp));
      parts.push(JSON.stringify(notCapturedPage({ start, end, path: c.path, vw: c.vw, vh: c.vh, later })).slice(1, -1));
      continue;
    }
    captured++;
    const from = k > 0 && evs[k - 1].type === 4 ? k - 1 : k; // the copy's own size and address come just before it
    const at = evs[from].timestamp;
    const card = at - 1 > start ? notCapturedPage({ start, end: at - 1, path: c.path, vw: c.vw, vh: c.vh, later: true, soon: true }) : [];
    parts.push(JSON.stringify([...card, ...evs.slice(from)]).slice(1, -1));
  }
  return captured ? `[${parts.join(",")}]` : null;
}

function readEvents(d: Buffer | Uint8Array): { type: number; timestamp: number }[] {
  try {
    const evs = JSON.parse(gunzipSync(d).toString("utf8")) as { type?: unknown; timestamp?: unknown }[];
    return Array.isArray(evs) ? (evs.filter((e) => e && typeof e.timestamp === "number" && typeof e.type === "number") as { type: number; timestamp: number }[]) : [];
  } catch { return []; }
}

/** rrweb events that draw a plain card saying this page has no video, from start until end. */
export function notCapturedPage(o: { start: number; end: number; path: string | null; vw: number | null; vh: number | null; later: boolean; soon?: boolean }) {
  let id = 1;
  const el = (tagName: string, style: string, childNodes: unknown[] = []) => ({ type: 2, tagName, attributes: style ? { style } : {}, childNodes, id: id++ });
  const text = (t: string) => ({ type: 3, textContent: t, id: id++ });
  const line = (t: string, style: string) => el("div", style, [text(t)]);
  const body = el("body", "margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#f4f4f5;font:15px/1.45 -apple-system,system-ui,Segoe UI,Roboto,sans-serif;color:#3f3f46;text-align:center", [
    el("div", "max-width:300px;padding:24px", [
      line("No video for this page", "font-weight:600;font-size:17px;color:#18181b"),
      line(o.path ?? "", "margin-top:6px;font-size:13px;color:#71717a;word-break:break-all"),
      line(`The visitor was on this page, but the first picture of it was lost on the way, so the video can't show this part. The steps on the right are still correct.${o.soon ? " The video picks up in a moment, once the picture was sent again." : o.later ? " The video picks up again on the next page." : ""}`, "margin-top:12px"),
    ]),
  ]);
  const node = { type: 0, id: id++, childNodes: [{ type: 1, name: "html", publicId: "", systemId: "", id: id++ }, el("html", "", [el("head", ""), body])] };
  const events: { type: number; data: unknown; timestamp: number }[] = [
    { type: 4, data: { href: `https://syruvia.com${o.path ?? "/"}`, width: o.vw ?? 390, height: o.vh ?? 844 }, timestamp: o.start },
    { type: 2, data: { node, initialOffset: { top: 0, left: 0 } }, timestamp: o.start },
  ];
  // keeps the video running for as long as they stayed on the page
  if (o.end > o.start) events.push({ type: 5, data: { tag: "sa-no-video", payload: { path: o.path } }, timestamp: o.end });
  return events;
}

function joinChunks(datas: (Buffer | Uint8Array)[]): string {
  const parts: string[] = [];
  for (const d of datas) {
    try {
      const t = gunzipSync(d).toString("utf8").trim();
      if (t.length > 2 && t[0] === "[") parts.push(t.slice(1, -1));
    } catch { /* skip a damaged chunk */ }
  }
  return `[${parts.join(",")}]`;
}

/** The most recent saved copy of a page (its first seconds), used as the heat map background. */
export async function pageSnapshot(path: string, device: "desktop" | "mobile") {
  const width = device === "mobile" ? Prisma.sql`c.vw < 768` : Prisma.sql`c.vw >= 768`;
  const first = await prisma.$queryRaw<{ sessionId: string; page: number; vw: number; vh: number; ts: Date }[]>`
    SELECT c."sessionId", c.page, c.vw, c.vh, c.ts FROM "ReplayChunk" c
     WHERE c.path = ${path} AND c.seq = 0 AND ${width} AND c.bytes > 1000
       AND EXISTS (SELECT 1 FROM "ReplayChunk" n WHERE n."sessionId" = c."sessionId" AND n.page = c.page AND n.seq = 1)
     ORDER BY c.ts DESC LIMIT 1`;
  const f = first[0] ?? (await prisma.$queryRaw<{ sessionId: string; page: number; vw: number; vh: number; ts: Date }[]>`
    SELECT c."sessionId", c.page, c.vw, c.vh, c.ts FROM "ReplayChunk" c WHERE c.path = ${path} AND c.seq = 0 AND ${width} AND c.bytes > 1000 ORDER BY c.ts DESC LIMIT 1`)[0];
  if (!f) return null;
  const chunks = await prisma.replayChunk.findMany({ where: { sessionId: f.sessionId, page: f.page, seq: { lte: 1 } }, orderBy: { seq: "asc" }, select: { page: true, path: true, data: true } });
  return { vw: f.vw, vh: f.vh, takenAt: f.ts, eventsJson: joinChunks(hideTypedChunks(chunks).map((c) => c.data)) };
}

export async function replayStorage() {
  const [r] = await prisma.$queryRaw<{ bytes: unknown; sessions: unknown; oldest: Date | null }[]>`SELECT COALESCE(SUM(bytes), 0) bytes, COUNT(*) sessions, MIN("startedAt") oldest FROM "Replay"`;
  return { bytes: Number(r.bytes), sessions: Number(r.sessions), oldest: r.oldest };
}

/**
 * Recordings of people are never deleted. Only those of likely bots (lib/bot-score.ts) are, after 2 days (time to
 * check one); a visit that placed an order or belongs to the team is not one.
 */
export async function pruneReplays() {
  const botCutoff = new Date(Date.now() - 2 * 86_400_000);
  const over = await prisma.$queryRaw<{ sessionId: string }[]>`
    SELECT r."sessionId" FROM "Replay" r JOIN "WebSession" s ON s.id = r."sessionId"
     WHERE s."isBot" AND s.internal IS NULL AND s."orderId" IS NULL AND r."lastAt" < ${botCutoff}`;
  let removed = 0;
  for (let i = 0; i < over.length; i += 500) {
    const ids = over.slice(i, i + 500).map((o) => o.sessionId);
    await prisma.replayChunk.deleteMany({ where: { sessionId: { in: ids } } });
    removed += (await prisma.replay.deleteMany({ where: { sessionId: { in: ids } } })).count;
  }
  return { removed, ...(await replayStorage()) };
}

/**
 * Tracking events of visits marked as bots, once they are 3 days old (their recordings go after 2 days, see above).
 * Bots sent 80% of all events in Dec 2026 (~200k a day, ~200 MB), so keeping them would
 * grow the paid disk for nothing. The visit row itself
 * stays (bot counts by day keep working); a visit that placed an order, or a team member's visit, keeps everything.
 * Goes through time in 6-hour steps from where it stopped last time, so each run only reads new rows.
 */
export async function pruneBotEvents(budgetMs = 60_000) {
  const KEY_AT = "bot_events_pruned_to", started = Date.now();
  const cut = new Date(Date.now() - 3 * 86_400_000);
  const saved = (await prisma.setting.findUnique({ where: { key: KEY_AT } }))?.value as string | undefined;
  let from = saved ? new Date(saved) : (await prisma.event.findFirst({ orderBy: { ts: "asc" }, select: { ts: true } }))?.ts;
  let removed = 0;
  while (from && from < cut && Date.now() - started < budgetMs) {
    const to = new Date(Math.min(from.getTime() + 6 * 3_600_000, cut.getTime()));
    removed += await prisma.$executeRaw`DELETE FROM "Event" e USING "WebSession" s
      WHERE e."sessionId" = s.id AND e.ts >= ${from} AND e.ts < ${to}
        AND s."isBot" AND s.internal IS NULL AND s."orderId" IS NULL`;
    from = to;
    await prisma.setting.upsert({ where: { key: KEY_AT }, create: { key: KEY_AT, value: from.toISOString() }, update: { value: from.toISOString() } });
  }
  return { removed, upTo: from?.toISOString() ?? null };
}

let lastPrune = 0;
/** Called from the ingest path: prunes at most once an hour per server process, in the background. */
export function pruneSometimes() {
  if (Date.now() - lastPrune < 3_600_000) return;
  lastPrune = Date.now();
  pruneReplays().then(() => pruneBotEvents()).catch((e) => console.error("replay prune", e));
}
