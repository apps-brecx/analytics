import { ownerState } from "@/lib/connect/owner";
import { pageSnapshot } from "@/lib/site/replay";

export const dynamic = "force-dynamic";

/** A saved copy of a page for the heat map background. Owner's browser only, like recordings. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const path = q.get("path") ?? "";
  if (!path.startsWith("/")) return new Response("bad request", { status: 400 });
  if (!(await ownerState()).isOwner) return new Response("locked", { status: 403 });
  const snap = await pageSnapshot(path.slice(0, 300), q.get("device") === "mobile" ? "mobile" : "desktop");
  if (!snap) return new Response("none", { status: 404 });
  return new Response(`{"vw":${snap.vw},"vh":${snap.vh},"takenAt":${JSON.stringify(snap.takenAt)},"events":${snap.eventsJson}}`, { headers: { "content-type": "application/json", "cache-control": "private, max-age=120" } });
}
