import { PageTitle } from "@/components/PageTitle";
// One breakdown across several recorded visits: the main reasons people left, which visits each applies to,
// what to fix first, and a line per visit that links to its recording.
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back/BackLink";
import { Shell } from "@/components/Shell";
import { Locked } from "@/components/search/Bits";
import { GroupWaiting } from "@/components/site/GroupWaiting";
import { InfoTip } from "@/components/ui/InfoTip";
import { ownerState } from "@/lib/connect/owner";
import { getGroup } from "@/lib/site/group-analysis";
import { STORE_TZ } from "@/lib/tz";
import { visitSearches } from "@/lib/site/visit-search";
import { searchShort } from "@/lib/site/search-match";
import { campaignShort, visitCampaigns } from "@/lib/site/visit-campaign";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

const KIND: Record<string, string> = { problem: "var(--st-critical)", good: "var(--st-good)", note: "var(--border-strong)" };
const fmtWhen = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
const device = (d: string | null) => (d === "mobile" ? "phone" : d ?? "device unknown");

export default async function GroupPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const { isOwner } = await ownerState();
  if (!isOwner) return <Shell path="/site/sessions" sp={searchParams}><Locked what="Visit breakdowns" /></Shell>;
  if (!/^[a-z0-9]{8,40}$/i.test(params.id)) notFound();
  const g = await getGroup(params.id);
  if (!g) notFound();
  const n = g.sessionIds.length;
  const rep = g.status === "done" ? g.report : null;
  const byN = new Map(g.visits.map((v) => [v.n, v]));
  const [googleSearch, camps] = await Promise.all([visitSearches(g.visits.map((v) => v.id)), visitCampaigns(g.visits.map((v) => v.id))]);
  const title = `Breakdown of ${n} visits`;
  const visitLink = (num: number) => {
    const v = byN.get(num);
    return v ? <Link key={num} href={`/site/sessions/${v.id}`} className="muted rounded border border-[var(--border)] px-1.5 py-px text-xs tabular-nums hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]">Visit {num}</Link> : null;
  };

  return (
    <Shell path="/site/sessions" sp={searchParams}>
      <BackLink parent={["Recordings", "/site/sessions"]} here={title} />
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <PageTitle>{title}</PageTitle>
        <InfoTip term="groupBreakdown" />
        <span className="muted text-xs">{fmtWhen(g.createdAt)}{g.requestedBy ? ` · ${g.requestedBy}` : ""}{g.costUsd != null ? ` · ${Math.max(1, Math.round(g.costUsd * 100))}¢` : ""}</span>
      </div>

      <section className="card">
        {g.status === "running" && <GroupWaiting id={g.id} count={n} />}
        {g.status === "failed" && <div className="px-4 py-3 text-sm text-[var(--bad-text)]">{g.error ?? "The breakdown failed. Try again."}</div>}
        {rep && (
          <div className="max-w-[78ch] px-4 pb-4 pt-3 text-sm leading-relaxed">
            <div className="space-y-2 text-[14.5px] leading-relaxed">{rep.story.split(/\n\s*\n/).map((p, i) => <p key={i}>{p}</p>)}</div>
            {rep.reasons.length > 0 && (
              <>
                <h3 className="muted mb-1.5 mt-4 text-xs font-semibold">Common reasons</h3>
                <ul className="space-y-2.5">
                  {rep.reasons.map((r, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: KIND[r.kind] ?? KIND.note }} />
                      <div className="min-w-0">
                        <div>{r.text}</div>
                        {r.visits.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{[...new Set(r.visits)].sort((a, b) => a - b).map(visitLink)}</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {rep.fix && (
              <>
                <h3 className="muted mb-1 mt-4 text-xs font-semibold">What to fix first</h3>
                <p>{rep.fix}</p>
              </>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <div className="panel-head"><h2 className="section">Each visit</h2></div>
        <ol className="divide-y divide-[var(--border)]">
          {g.visits.map((v) => {
            const line = rep?.visits.find((x) => x.n === v.n)?.line;
            return (
              <li key={v.id}>
                <Link href={`/site/sessions/${v.id}`} className="flex items-start gap-3 px-4 py-2.5 text-sm hover:bg-[var(--grid)]">
                  <span className="muted w-5 shrink-0 pt-px text-right text-xs tabular-nums">{v.n}</span>
                  <span className="min-w-0">
                    <span className="muted block text-xs">{fmtWhen(v.startedAt)} · {device(v.device)} · {v.outcome}{campaignShort(camps.get(v.id)) ? ` · ${campaignShort(camps.get(v.id))}` : ""}{searchShort(googleSearch.get(v.id)) ? ` · ${searchShort(googleSearch.get(v.id))}` : ""}</span>
                    {line && <span className="mt-0.5 block leading-relaxed">{line}</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>
    </Shell>
  );
}
