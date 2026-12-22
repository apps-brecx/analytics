import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Locked } from "@/components/search/Bits";
import { ownerState } from "@/lib/connect/owner";
import { getFilters, qs } from "@/lib/filters";
import { KIND, LIST_KINDS, kindWord, visibleLists } from "@/lib/lists";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

/** Where each kind of record can be ticked, for the empty page. */
const WHERE: [string, string][] = [["/site/sessions", "Recordings"], ["/site/visitors", "Visitors"], ["/products", "Products"], ["/creative", "Ads"], ["/customers/reorder", "Customers due to reorder"], ["/search", "Search results"]];

export default async function ListsPage({ searchParams }: { searchParams: SP }) {
  const { isOwner } = await ownerState();
  if (!isOwner) return <Shell path="/lists" sp={searchParams}><Locked what="Lists" /></Shell>;
  const f = await getFilters(searchParams);
  const lists = await visibleLists(await viewerId());
  const kinds = LIST_KINDS.filter((k) => lists.some((l) => l.kind === k));
  return (
    <Shell path="/lists" sp={searchParams}>
      <div className="page-head">
        <PageTitle>Lists</PageTitle>
        <span className="muted">Your saved groups of orders, customers, products, ads, visitors and recordings.</span>
      </div>
      {lists.length ? kinds.map((k) => (
        <section key={k} className="space-y-2">
          <h2 className="section">{KIND[k].label}</h2>
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(240px,1fr))]">
            {lists.filter((l) => l.kind === k).map((l) => (
              <Link key={l.id} href={`/lists/${l.id}${qs(f, {})}`} className="card list-card flex flex-col gap-1 p-3.5">
                <span className="truncate text-[15px] font-semibold">{l.name}</span>
                <span className="text-[20px] font-semibold tabular-nums">{kindWord(l.kind, l.count)}</span>
                <span className="muted mt-auto flex flex-wrap justify-between gap-2 text-xs">
                  <span>{l.mine ? (l.shared ? "Shared with the team" : "Only you") : `Shared by ${l.ownerName ?? "a teammate"}`}</span>
                  <span>Changed {day.format(l.updatedAt)}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      )) : (
        <section className="card mx-auto max-w-2xl p-6">
          <h2 className="section">No lists yet</h2>
          <p className="muted mt-1 text-sm">Tick the boxes next to recordings, visitors, products, ads, customers or orders, then press <b>Add to list</b> at the bottom of the screen. Every order, customer, product, ad, visitor and recording page also has an <b>Add to list</b> button at the top.</p>
          <div className="mt-3 flex flex-wrap gap-2">{WHERE.map(([href, label]) => <Link key={href} href={`${href}${qs(f, {})}`} className="btn btn-sm">{label}</Link>)}</div>
        </section>
      )}
    </Shell>
  );
}
