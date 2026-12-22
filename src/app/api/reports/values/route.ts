// Values of a breakdown for the Filter picker: GET ?dim=product&q=vanilla&from=&to=&ch=a,b
import { DIM } from "@/lib/reports/catalog";
import { dimValues } from "@/lib/reports/engine";
import { guard, json, RangeZ, realChannels } from "@/lib/reports/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const no = await guard(req);
  if (no) return no;
  const u = new URL(req.url);
  const dim = u.searchParams.get("dim") ?? "";
  const range = RangeZ.safeParse({ from: u.searchParams.get("from"), to: u.searchParams.get("to") });
  if (!DIM.has(dim) || !range.success) return json({ error: "Bad request." }, 400);
  const channels = await realChannels((u.searchParams.get("ch") ?? "").split(",").filter(Boolean).slice(0, 100));
  try {
    return json({ values: await dimValues(dim, { range: range.data, channels }, (u.searchParams.get("q") ?? "").slice(0, 100), 80) });
  } catch (e) {
    console.error("[reports] values failed", e);
    return json({ error: "Couldn't load the choices." }, 500);
  }
}
