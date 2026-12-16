import { NextResponse } from "next/server";
import { includedChannels, liveData } from "@/lib/site/live";
import { cached } from "@/lib/timed";
import { canView } from "@/lib/users";

export const dynamic = "force-dynamic";

/** The Live now snapshot. Several open tabs within a few seconds share one database read. */
export async function GET() {
  if (!(await canView())) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const channels = await includedChannels();
  const data = await cached(`live:snapshot:${channels.join(",")}`, 4_000, () => liveData(channels));
  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
