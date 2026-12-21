import Link from "next/link";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { qs, type Filters } from "@/lib/filters";
import type { JourneyItem } from "@/lib/records";
import { SessionStrip } from "@/components/site/SessionStrip";
import { Chip, DeviceIcon } from "@/components/site/Bits";
import { OUTCOME, dur, outcomeOf, visitorName } from "@/lib/site/common";
import { Tag } from "@/components/search/Bits";
import { searchShort } from "@/lib/site/search-match";

export const JOURNEY_SHOW = { all: "Everything", orders: "Orders", ads: "Ad clicks", email: "Email clicks", visits: "All visits", recorded: "Recordings" } as const;
export type JourneyShow = keyof typeof JOURNEY_SHOW;

const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
const dayLabel = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const time = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

const KIND_STYLE: Record<string, { label: string; color: string }> = {
  order: { label: "Order", color: "var(--st-good)" },
  refund: { label: "Refund", color: "var(--st-critical)" },
  ad: { label: "Ad click", color: "var(--series-2)" },
  email: { label: "Email click", color: "var(--series-7)" },
  sms: { label: "SMS click", color: "var(--series-7)" },
  visit: { label: "Visit", color: "var(--series-1)" },
};

export function keepItem(i: JourneyItem, show: JourneyShow) {
  if (show === "all") return true;
  if (show === "orders") return i.kind === "order" || i.kind === "refund";
  if (show === "visits") return i.kind === "visit" || i.kind === "shopify_visit";
  if (show === "recorded") return i.kind === "visit" && Boolean(i.session.recorded);
  const ch = i.kind === "visit" ? i.session.channel : i.kind === "shopify_visit" ? i.channel : "";
  if (show === "ads") return ch.endsWith("_paid");
  return ch === "email" || ch === "sms";
}

function styleOf(i: JourneyItem) {
  if (i.kind === "order" || i.kind === "refund") return KIND_STYLE[i.kind];
  const ch = i.kind === "visit" ? i.session.channel : i.channel;
  return KIND_STYLE[ch.endsWith("_paid") ? "ad" : ch === "email" ? "email" : ch === "sms" ? "sms" : "visit"];
}

/** A customer's visits, ad and email clicks, orders and refunds on one line of time, newest first. */
export function Journey({ items, f, multiBrowser }: { items: JourneyItem[]; f: Filters; multiBrowser: boolean }) {
  const groups: { day: string; items: JourneyItem[] }[] = [];
  for (const i of items) {
    const d = dayLabel(i.at);
    if (groups[groups.length - 1]?.day !== d) groups.push({ day: d, items: [] });
    groups[groups.length - 1].items.push(i);
  }
  return (
    <div>
      {groups.map((g) => (
        <div key={g.day}>
          <div className="border-b border-[var(--grid)] bg-[var(--surface-2)] px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">{g.day}</div>
          {g.items.map((i, k) => {
            const st = styleOf(i);
            return (
              <div key={`${i.kind}-${k}-${i.at.getTime()}`} className="flex gap-3 border-b border-[var(--grid)] px-3 py-2">
                <div className="w-[4.5rem] shrink-0 pt-0.5 text-right text-xs tabular-nums text-[var(--text-secondary)]">{i.kind === "shopify_visit" && !i.exact ? "–" : time(i.at)}</div>
                <div className="flex w-3 shrink-0 justify-center pt-1.5"><span className="h-2 w-2 rounded-full" style={{ background: st.color }} /></div>
                <div className="min-w-0 flex-1 text-sm">
                  <Body i={i} label={st.label} f={f} multiBrowser={multiBrowser} />
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Body({ i, label, f, multiBrowser }: { i: JourneyItem; label: string; f: Filters; multiBrowser: boolean }) {
  switch (i.kind) {
    case "order":
      return (
        <div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{label}</span>
            <Link className="rec-link font-medium" href={`/orders/${i.id}${qs(f, {})}`}>{i.name}</Link>
            <span className="tabular-nums">{usd(i.net)}</span>
            <span className="muted">{i.channelName}</span>
            {i.isFirst && <Tag>First order</Tag>}
            {i.cancelled && <Tag tone="bad">Cancelled</Tag>}
            {i.test && <Tag>Test</Tag>}
            {i.codes.map((c) => <Tag key={c}>{c}</Tag>)}
          </div>
          {i.items.length > 0 && <div className="muted mt-0.5 truncate text-xs">{i.items.join(" · ")}</div>}
        </div>
      );
    case "refund":
      return <div className="flex flex-wrap items-center gap-x-2"><span className="font-medium">{label}</span><span className="tabular-nums">{usd(i.amount)}</span><span className="muted">on</span><Link className="rec-link" href={`/orders/${i.orderId}${qs(f, {})}`}>{i.orderName}</Link></div>;
    case "visit": {
      const v = i.session, out = outcomeOf(v);
      const start = new Date(v.startedAt).getTime(), end = Math.max(new Date(v.endedAt).getTime(), start + 1000);
      return (
        // The whole row opens the visit through a link laid over it; the channel name is its own link on top, since a
        // link inside a link is invalid HTML and makes the browser redraw the page.
        <div className="relative rounded-[var(--radius)] hover:bg-[color-mix(in_srgb,var(--accent)_5%,transparent)]">
          <Link href={`/site/sessions/${v.id}${qs(f, {})}`} className="absolute inset-0 rounded-[var(--radius)]" aria-label={`Open this visit: ${label}`} />
          <div className="pointer-events-none relative flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-medium">{label}</span>
            <span className="pointer-events-auto"><ChannelLink channel={v.channel} /></span>
            {searchShort({ exact: v.searchExact, terms: v.searchTerms, keyword: v.searchKeyword }) && <span>{searchShort({ exact: v.searchExact, terms: v.searchTerms, keyword: v.searchKeyword })}</span>}
            {i.campaign && <span className="muted">campaign <span className="text-[var(--text-primary)]">{i.campaign.name}</span></span>}
            {i.ad && <span className="muted">ad <span className="text-[var(--text-primary)]">{i.ad.name}</span></span>}
            <span className="ml-auto flex items-center gap-1.5">
              {v.recorded && <Chip>▶ Recording</Chip>}
              <Chip color={OUTCOME[out].color}>{OUTCOME[out].label}</Chip>
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-[var(--text-secondary)]">
            <span className="truncate">landed on {v.landingPage ?? "/"}</span>
            <span>{v.pageviews} page{v.pageviews === 1 ? "" : "s"} · {dur(Math.max(v.engagedMs, 0))} active</span>
            <span className="inline-flex items-center gap-1"><DeviceIcon device={v.device} />{v.browser}{v.os ? ` · ${v.os}` : ""}</span>
            {multiBrowser && <span>{visitorName(v.visitorId)}</span>}
            <span className="min-w-[120px] flex-1"><SessionStrip events={i.strip} start={start} end={end} height={14} /></span>
          </div>
        </div>
      );
    }
    case "shopify_visit":
      return (
        <div>
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="font-medium">{label === "Visit" ? "Visit" : label}</span>
            <span><ChannelLink channel={i.channel} /></span>
            {i.campaign && <span className="muted">campaign {i.campaign.href ? <Link className="rec-link" href={`${i.campaign.href}${qs(f, {})}`}>{i.campaign.name}</Link> : i.campaign.name}</span>}
          </div>
          <div className="muted mt-0.5 truncate text-xs">
            Recorded by Shopify as the {i.which} visit before <Link className="rec-link" href={`/orders/${i.orderId}${qs(f, {})}`}>{i.orderName}</Link>
            {i.exact ? "" : " (Shopify kept no time for it)"}
            {i.landing ? ` · landed on ${shortUrl(i.landing)}` : ""}{i.referrer ? ` · from ${shortUrl(i.referrer)}` : ""}
          </div>
        </div>
      );
  }
}

function shortUrl(u: string) {
  try { const x = new URL(u, "https://syruvia.com"); return (x.hostname.replace(/^www\./, "") === "syruvia.com" ? "" : x.hostname.replace(/^www\./, "")) + x.pathname; } catch { return u.slice(0, 80); }
}
