import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import type { ListKind } from "@/lib/lists";
import { Shell } from "@/components/Shell";
import { HitRow, KindIcon } from "@/components/search/Bits";
import { ownerState } from "@/lib/connect/owner";
import { GROUP_LABEL, search, type Kind } from "@/lib/search";

/** Counts stop at 10,000 per group (see COUNT_CAP in lib/search). */
const many = (n: number) => (n >= 10_000 ? `${n.toLocaleString()}+` : n.toLocaleString());

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** A result that can go on a list: its kind and id, read from the page it links to. */
const RECORD_PAGES: [RegExp, ListKind][] = [[/^\/orders\/([^/?#]+)/, "order"], [/^\/customers\/([^/?#]+)/, "customer"], [/^\/products\/(?!sku\b|item\b)([^/?#]+)/, "product"], [/^\/ads\/([^/?#]+)/, "ad"], [/^\/site\/visitors\/([^/?#]+)/, "visitor"], [/^\/site\/sessions\/([^/?#]+)/, "session"]];
function recordOf(href: string): { kind: ListKind; id: string } | null {
  for (const [re, kind] of RECORD_PAGES) { const m = re.exec(href); if (m) { try { return { kind, id: decodeURIComponent(m[1]) }; } catch { return null; } } }
  return null;
}
/** The header tick box of a group: every result of the group's first listable kind. */
function groupSel(hits: { href: string }[]): { kind: ListKind; ids: string[] } | null {
  const recs = hits.map((h) => recordOf(h.href)).filter((x): x is { kind: ListKind; id: string } => Boolean(x));
  return recs.length ? { kind: recs[0].kind, ids: recs.filter((r) => r.kind === recs[0].kind).map((r) => r.id) } : null;
}

export default async function SearchPage({ searchParams }: { searchParams: SP }) {
  const q = one(searchParams.q).slice(0, 80);
  const only = (one(searchParams.in) in GROUP_LABEL ? one(searchParams.in) : null) as Kind | null;
  const { isOwner } = await ownerState();
  const res = await search(q, { owner: isOwner, limit: only ? 100 : 8, only, deep: true });
  const short = q.trim().replace(/^#/, "").length < 2;
  const href = (k: Kind | null) => `/search?q=${encodeURIComponent(q)}${k ? `&in=${k}` : ""}`;

  return (
    <Shell path="/search" sp={searchParams}>
      <div>
        <PageTitle>Search</PageTitle>
        <form action="/search" method="get" className="mt-3 flex max-w-3xl gap-2" role="search">
          <input name="q" defaultValue={q} className="input flex-1 !py-2 !text-sm" placeholder="Order number, customer name or email, product, SKU, campaign, discount code" aria-label="Search" autoComplete="off" maxLength={80} autoFocus={short} />
          <button className="btn btn-primary">Search</button>
        </form>
      </div>

      {short ? (
        <section className="card max-w-3xl p-5 text-sm">
          <h2 className="section mb-3">What you can look up</h2>
          <DataTable>
            <tbody>
              <tr><td className="w-56 font-medium">Order number</td><td className="muted">Items, what the customer paid, product cost, shipping label, payment fee, profit, where the order came from and the visits before it.</td></tr>
              <tr><td className="font-medium">Tracking number or Shopify order id</td><td className="muted">The same order page.</td></tr>
              <tr><td className="font-medium">Product name or SKU</td><td className="muted">Sales, margin, stock, cost history, which channels sell it and what it is bought with.</td></tr>
              <tr><td className="font-medium">Customer email</td><td className="muted">Every order by that customer, lifetime value and their visits. Type the full address; emails are stored only as a fingerprint.</td></tr>
              <tr><td className="font-medium">Campaign, ad set or ad name</td><td className="muted">Spend, the orders our model credits to it and what the platform claims.</td></tr>
              <tr><td className="font-medium">Discount code</td><td className="muted">How often it was used and every order that used it.</td></tr>
            </tbody>
          </DataTable>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="muted">{many(res.count)} result{res.count === 1 ? "" : "s"} for <span className="font-medium text-[var(--text-primary)]">&ldquo;{res.q}&rdquo;</span></span>
            {only && <Link href={href(null)} className="rec-link">Show every type</Link>}
          </div>
          {res.locked && (
            <div className="card max-w-3xl p-3 text-sm"><span className="font-medium">Orders, customers, discount codes and visitors are hidden on this device.</span> <span className="muted"><Link href="/signin" className="rec-link">Sign in</Link> to search them.</span></div>
          )}
          {res.groups.map((g) => (
            <section key={g.kind} className="card max-w-3xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border)] px-3.5 py-2.5">
                <h2 className="section flex items-center gap-2">{groupSel(g.hits) && <SelectAll kind={groupSel(g.hits)!.kind} ids={groupSel(g.hits)!.ids} label={`Tick every ${g.label.toLowerCase()} result shown`} />}<KindIcon kind={g.kind} size={14} />{g.label}</h2>
                <span className="muted text-xs tabular-nums">{g.total > g.hits.length ? <>{g.hits.length} of {many(g.total)} · {!only && <Link href={href(g.kind)} className="rec-link">See all</Link>}{only && "showing the first 100"}</> : `${many(g.total)}`}</span>
              </div>
              {g.hits.map((h) => { const r = recordOf(h.href); return r ? (
                <div key={`${h.kind}:${h.id}`} className="flex items-center"><span className="shrink-0 pl-3.5"><SelectBox kind={r.kind} id={r.id} label={`Tick ${h.title}`} /></span><div className="min-w-0 flex-1"><HitRow hit={h} /></div></div>
              ) : <HitRow key={`${h.kind}:${h.id}`} hit={h} />; })}
            </section>
          ))}
          {!res.groups.length && !res.locked && (
            <div className="card max-w-3xl p-8 text-center">
              <div className="text-sm font-medium">Nothing matches &ldquo;{res.q}&rdquo;</div>
              <p className="muted mx-auto mt-1 max-w-md text-sm">Names, emails, order numbers, products, SKUs, campaigns and discount codes match on any part. Tracking numbers need to be typed in full.</p>
            </div>
          )}
        </>
      )}
    </Shell>
  );
}
