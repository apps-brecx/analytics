import { ownerState } from "@/lib/connect/owner";
import { search } from "@/lib/search";

export const dynamic = "force-dynamic";

/** Type-ahead for the search box. Shopper records (orders, customers, visitors) are only returned to signed-in browsers. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q");
  const { isOwner, claimed } = await ownerState();
  if (claimed && !isOwner) return Response.json({ error: "Sign in first." }, { status: 401 }); // sign-in is required and this browser isn't signed in
  const result = await search(q, { owner: isOwner, limit: 5 });
  return Response.json(result, { headers: { "cache-control": "private, no-store" } });
}
