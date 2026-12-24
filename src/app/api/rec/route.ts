import { NextResponse } from "next/server";
import { parseUa } from "@/lib/collector";
import { clientIp, isInternalIp, markSession, sessionIsInternal } from "@/lib/internal-traffic";
import { CHUNK_MAX, parseChunkMeta, pruneSometimes, replayConfig, saveChunk } from "@/lib/site/replay";
import { isUnrecordedPath } from "@/lib/site/record-privacy";
import { sessionIsBot } from "@/lib/bot-score";

export const dynamic = "force-dynamic";

const ALLOWED = (process.env.PIXEL_ORIGINS || "https://syruvia.com,https://www.syruvia.com,https://syruvia.myshopify.com,https://1afd15-57.myshopify.com").split(",");
const okOrigin = (o: string | null) => !o || ALLOWED.includes(o) || /^https:\/\/[a-z0-9-]+\.syruvia\.com$/.test(o) || /\.shopifypreview\.com$/.test(o) || (process.env.NODE_ENV !== "production" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o));

/** Recorder chunks: gzip (or plain JSON when the page was closing) in the body, the rest in the query string. */
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const headers = { "access-control-allow-origin": origin ?? "*", vary: "origin" };
  if (!okOrigin(origin)) return new NextResponse(null, { status: 403, headers });
  const meta = parseChunkMeta(new URL(req.url).searchParams);
  if (!meta) return new NextResponse(null, { status: 400, headers });
  if (parseUa(req.headers.get("user-agent") ?? "").isBot || !(await replayConfig()).enabled) return new NextResponse(null, { status: 204, headers });
  // The team's own visits are not recorded: a team address marks the visit, and a visit already
  // marked (team browser, theme editor...) keeps nothing, even from a recorder cached earlier.
  if (await isInternalIp(clientIp(req.headers))) {
    await markSession(meta.s, "ip").catch(() => {});
    return new NextResponse(null, { status: 204, headers });
  }
  if (await sessionIsInternal(meta.s).catch(() => false)) return new NextResponse(null, { status: 204, headers });
  // A visit already scored as a likely bot (lib/bot-score.ts) keeps no recording: it would only fill the storage.
  if (await sessionIsBot(meta.s).catch(() => false)) return new NextResponse(null, { status: 204, headers });
  // Checkout and password-setting pages are not recorded. A recorder that still uploads one is dropped here.
  if (isUnrecordedPath(meta.path)) return new NextResponse(null, { status: 204, headers });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > CHUNK_MAX) return new NextResponse(null, { status: 413, headers });
  try {
    const body = Buffer.from(await req.arrayBuffer());
    const saved = await saveChunk(meta, body);
    pruneSometimes();
    return new NextResponse(null, { status: saved ? 204 : 202, headers });
  } catch (e) {
    console.error("rec", e);
    return new NextResponse(null, { status: 500, headers });
  }
}
