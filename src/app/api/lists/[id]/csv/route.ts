// Download a saved list as a spreadsheet (CSV). Same access as the list page: the list's maker, or anyone if it is shared.
import { NextResponse, type NextRequest } from "next/server";
import { canView } from "@/lib/users";
import { listTable, openList, toCsv } from "@/lib/lists";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (!(await canView())) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const list = await openList(params.id, await viewerId());
  if (!list) return NextResponse.json({ error: "List not found." }, { status: 404 });
  const table = await listTable(list.kind, list.items.map((i) => i.refId));
  const origin = req.headers.get("x-forwarded-host") ? `https://${req.headers.get("x-forwarded-host")}` : req.nextUrl.origin;
  const file = `${list.name.replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-") || "list"}.csv`;
  return new NextResponse("﻿" + toCsv(table, origin), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file}"`, "cache-control": "no-store" },
  });
}
