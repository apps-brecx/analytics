import { ownerState } from "@/lib/connect/owner";
import { GROUP_LABEL, search, type Kind } from "@/lib/search";

export const dynamic = "force-dynamic";

/** Type-ahead for the search boxes. `in` narrows to one record type (the Customers page box), `limit` up to 10 per type.
 *  Shopper records (orders, customers, visitors) are only returned to signed-in browsers. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q");
  const only = url.searchParams.get("in");
  const limit = Math.min(10, Math.max(1, Number(url.searchParams.get("limit")) || 5));
  const { isOwner, claimed } = await ownerState();
  if (claimed && !isOwner) return Response.json({ error: "Sign in first." }, { status: 401 }); // sign-in is required and this browser isn't signed in
  const result = await search(q, { owner: isOwner, limit, only: only && only in GROUP_LABEL ? (only as Kind) : null });
  return Response.json(result, { headers: { "cache-control": "private, no-store" } });
}
