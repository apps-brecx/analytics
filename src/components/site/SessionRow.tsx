import Link from "next/link";
import { UrlText } from "@/components/url/UrlText";
import { channelLabel } from "@/lib/channels";
import { OUTCOME, clock, dur, outcomeLabel, outcomeOf, visitorName } from "@/lib/site/common";
import type { SessionRow as Row, StripEvent } from "@/lib/site/queries";
import { flagLine, type SessionMarks } from "@/lib/site/flags";
import { Chip, DeviceIcon, CountryTag } from "./Bits";
import { SessionStrip } from "./SessionStrip";
import { BotBadge } from "./BotBadge";
import { SelectBox } from "@/components/lists/SelectBox";
import { searchShort } from "@/lib/site/search-match";

/** One visit as a row: who, when, what happened, and a timeline you can read at a glance. A tick box on the left adds it to a list. */
export function SessionRow({ s, strip, href, showVisitor = true, marks }: { s: Row; strip: StripEvent[]; href: string; showVisitor?: boolean; marks?: SessionMarks }) {
  return (
    <div className="sess-row flex border-b border-[var(--grid)]">
      <div className="shrink-0 pl-3 pt-[15px]"><SelectBox kind="session" id={s.id} label={`Tick the ${clock(new Date(s.startedAt))} visit`} /></div>
      <RowBody s={s} strip={strip} href={href} showVisitor={showVisitor} marks={marks} />
    </div>
  );
}

function RowBody({ s, strip, href, showVisitor, marks }: { s: Row; strip: StripEvent[]; href: string; showVisitor: boolean; marks?: SessionMarks }) {
  const out = outcomeOf(s);
  const start = new Date(s.startedAt).getTime(), end = new Date(s.endedAt).getTime();
  const searched = searchShort({ exact: s.searchExact, terms: s.searchTerms, keyword: s.searchKeyword });
  return (
    <Link href={href} className="rowlink min-w-0 flex-1 !border-b-0 py-2.5 pl-2.5 pr-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs ${s.recorded ? "bg-[var(--accent)] text-white" : "border border-[var(--border)] text-[var(--text-secondary)]"}`} title={s.recorded ? "Recording available" : "No recording, steps only"}>{s.recorded ? "▶" : "≡"}</span>
        {showVisitor && <span className="font-medium">{s.who ?? visitorName(s.visitorId)}</span>}
        {showVisitor && !s.who && s.known && <span className="muted text-xs" title="Our tracking knows this shopper's email, but they have not ordered yet">known shopper</span>}
        <CountryTag c={s.country} />
        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]"><DeviceIcon device={s.device} /><span className="text-xs">{s.browser}{s.os ? ` · ${s.os}` : ""}</span></span>
        <span className="muted text-xs">{clock(new Date(s.startedAt))} · {dur(Math.max(s.engagedMs, 0))} active · {s.pageviews} page{s.pageviews === 1 ? "" : "s"}</span>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {marks?.analyzed ? <Chip color="var(--accent)" title="A visit breakdown is ready">Breakdown ready</Chip>
            : marks?.flags.length ? <span className="text-xs font-medium text-[var(--accent)]" title="Worth analyzing">Worth analyzing{flagLine(marks.flags) ? `: ${flagLine(marks.flags).toLowerCase()}` : ""}</span> : null}
          <BotBadge score={s.botScore} why={s.botWhy} />
          {s.rageClicks > 0 && <Chip color="var(--st-critical)">{s.rageClicks} rage</Chip>}
          {s.deadClicks > 0 && <Chip color="var(--st-warn)">{s.deadClicks} dead</Chip>}
          <Chip color={OUTCOME[out].color}>{outcomeLabel(s)}{out === "purchased" && s.revenue ? ` $${Math.round(s.revenue)}` : ""}</Chip>
        </span>
      </div>
      <div className="mt-1.5 pl-10">
        <SessionStrip events={strip} start={start} end={Math.max(end, start + 1000)} />
        <div className="muted mt-0.5 flex justify-between gap-3 text-xs">
          <span className="truncate">{channelLabel(s.channel)}{s.campaignName ? ` · ${s.campaignName}` : s.campaign && !searched ? ` · ${s.campaign}` : ""}{searched ? <> · <span className="text-[var(--text)]">{searched}</span></> : null} → landed on <UrlText url={s.landingPage ?? "/"} /></span>
          <span className="shrink-0 truncate">{s.exitPath && s.exitPath !== s.landingPage ? <>last page <UrlText url={s.exitPath} /></> : ""}</span>
        </div>
      </div>
    </Link>
  );
}
