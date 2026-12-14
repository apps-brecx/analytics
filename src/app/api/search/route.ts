import { ownerState } from "@/lib/connect/owner";
import { search } from "@/lib/search";

export const dynamic = "force-dynamic";

/** Type-ahead for the search box. Shopper records (orders, customers, visitors) are only returned to the owner's browser. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q");
  const { isOwner } = await ownerState();
  const result = await search(q, { owner: isOwner, limit: 5 });
  return Response.json(result, { headers: { "cache-control": "private, no-store" } });
}
