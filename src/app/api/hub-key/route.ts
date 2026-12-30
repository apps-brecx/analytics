import { NextResponse } from "next/server";
import { hubPublicKey } from "@/lib/connect/hub-sign";

export const dynamic = "force-dynamic";

/** The public half of the key this dashboard signs its Inventory Hub reads with. Public on purpose: it only checks signatures. */
export async function GET() {
  return NextResponse.json({ key: await hubPublicKey() }, { headers: { "cache-control": "no-store" } });
}
