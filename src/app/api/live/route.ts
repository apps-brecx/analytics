import { NextResponse } from "next/server";
import { liveData } from "@/lib/site/live";
import { cached } from "@/lib/timed";
import { canView } from "@/lib/users";

export const dynamic = "force-dynamic";

/** The Live now snapshot. Several open tabs within a few seconds share one database read. */
export async function GET() {
  if (!(await canView())) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const data = await cached("live:snapshot", 4_000, () => liveData());
  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
