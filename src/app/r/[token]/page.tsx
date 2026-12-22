import { PageTitle } from "@/components/PageTitle";
// A report shared by link with someone outside the team: read-only charts and tables, nothing about single
// orders or shoppers, and the dates the viewer picks. Works without signing in.
import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getFilters } from "@/lib/filters";
import { prisma } from "@/lib/db";
import { PRESET_LABELS, type Preset } from "@/lib/days";
import { toEngine } from "@/lib/reports/blocks";
import { runReport, type Result } from "@/lib/reports/engine";
import { linkCookie, linkPass } from "@/lib/reports/link";
import { blocksOf } from "@/lib/reports/store";
import { SharedReport } from "@/components/reports/Shared";
import { unlockLink } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shared report", robots: { index: false, follow: false }, referrer: "no-referrer" };
type SP = Record<string, string | string[] | undefined>;
const CHOICES: Preset[] = ["yesterday", "7d", "14d", "30d", "90d", "mtd", "qtd", "ytd"];

function Box({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-md p-8"><div className="card p-6 space-y-3">{children}</div></main>;
}

export default async function SharedPage({ params, searchParams }: { params: { token: string }; searchParams: SP }) {
  const token = params.token;
  const r = /^[A-Za-z0-9_-]{16,64}$/.test(token) ? await prisma.report.findFirst({ where: { linkToken: token, deletedAt: null } }) : null;
  if (!r) return <Box><h1 className="section">This link doesn&apos;t work</h1><p className="muted text-sm">It was turned off, or the address isn&apos;t complete. Ask the person who sent it for a new link.</p></Box>;
  if (r.linkExpires && r.linkExpires < new Date()) return <Box><h1 className="section">This link has run out</h1><p className="muted text-sm">Ask the person who sent it for a new link.</p></Box>;
  if (r.linkPassword && cookies().get(linkCookie(token))?.value !== linkPass(token, r.linkPassword)) {
    const wrong = searchParams.wrong;
    return <Box>
      <h1 className="section">{r.name}</h1>
      <p className="muted text-sm">This report needs a password. The person who shared it can tell you what it is.</p>
      <form action={unlockLink} className="space-y-2">
        <input type="hidden" name="token" value={token} />
        <input className="input w-full" type="password" name="pw" autoFocus autoComplete="current-password" aria-label="Password" />
        {wrong && <p className="rb-err text-sm">{wrong === "wait" ? "Too many tries. Wait 10 minutes and try again." : "That password isn't right."}</p>}
        <button className="btn btn-primary">Open report</button>
      </form>
    </Box>;
  }
  const preset = typeof searchParams.range === "string" && (CHOICES as string[]).includes(searchParams.range) ? searchParams.range : "7d";
  const compare = searchParams.compare === "none" ? "none" : "previous_period";
  const f = await getFilters({ range: preset, compare });
  const blocks = blocksOf(r.blocks);
  const results: Record<string, Result | { error: string }> = {};
  await Promise.all(blocks.map(async (b) => {
    if (b.kind !== "chart" || !b.spec) return;
    try { results[b.id] = await runReport(toEngine(b.spec), { range: f.range, compare: b.spec.compare && f.compare !== "none" ? f.compareRange : null, channels: f.channels }); }
    catch { results[b.id] = { error: "This chart couldn't load." }; }
  }));
  const href = (p: string) => `/r/${token}?range=${p}${compare === "none" ? "&compare=none" : ""}`;
  return (
    <main className="mx-auto max-w-[1200px] space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1"><PageTitle>{r.name}</PageTitle><div className="muted text-xs">Shared by {r.ownerName ?? "Syruvia"} · read only · {PRESET_LABELS[preset as Preset]}</div></div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Dates">{CHOICES.map((p) => <Link key={p} href={href(p)} className={`btn btn-sm ${p === preset ? "btn-primary" : ""}`}>{PRESET_LABELS[p]}</Link>)}</div>
      </div>
      <SharedReport blocks={blocks} results={results} />
    </main>
  );
}
