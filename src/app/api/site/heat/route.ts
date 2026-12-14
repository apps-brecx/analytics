import { NextResponse } from "next/server";
import { heatData } from "@/lib/site/queries";
import { canView } from "@/lib/users";

export const dynamic = "force-dynamic";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: Request) {
  if (!(await canView())) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const path = q.get("path") ?? "", from = q.get("from") ?? "", to = q.get("to") ?? "";
  if (!path.startsWith("/") || !DAY.test(from) || !DAY.test(to)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const mode = q.get("mode");
  const data = await heatData({ from, to }, path.slice(0, 300), q.get("device") === "mobile" ? "mobile" : "desktop", mode === "rage_click" || mode === "dead_click" ? mode : "click");
  return NextResponse.json(data);
}
