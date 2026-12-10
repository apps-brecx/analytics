import { ownerState } from "@/lib/connect/owner";
import { sessionEventsJson } from "@/lib/site/replay";

export const dynamic = "force-dynamic";

/** Every recorded event of one session, for the player. Owner's browser only. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(params.id)) return new Response("bad request", { status: 400 });
  if (!(await ownerState()).isOwner) return new Response("locked", { status: 403 });
  const json = await sessionEventsJson(params.id);
  if (!json) return new Response("none", { status: 404 });
  return new Response(json, { headers: { "content-type": "application/json", "cache-control": "private, max-age=60" } });
}
