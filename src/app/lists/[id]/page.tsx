import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Crumbs, Locked } from "@/components/search/Bits";
import { InfoTip } from "@/components/ui/InfoTip";
import { SubmitButton } from "@/components/SubmitButton";
import { deleteList, removeFromList, renameList, setListShared } from "@/app/actions/lists";
import { ownerState } from "@/lib/connect/owner";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { KIND, kindWord, listCompare, listTable, openList, type CompareRow } from "@/lib/lists";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });

/** "+52 pt", "+56%" or "+2m 28s": how far the list is from everyone else, coloured when one direction is better. */
function diff(r: CompareRow): { text: string; tone: string } | null {
  if (r.list == null || r.all == null) return null;
  const d = r.list - r.all;
  let text: string;
  if (r.fmt === "pct") text = `${d >= 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)} pt`;
  else if (r.fmt === "duration") text = `${d >= 0 ? "+" : "−"}${fmt(Math.abs(d), "duration")}`;
  else if (!r.all) return null;
  else { const p = d / Math.abs(r.all); text = `${p >= 0 ? "+" : "−"}${Math.abs(p * 100).toFixed(Math.abs(p) < 0.1 ? 1 : 0)}%`; }
  if (Math.abs(d) < 1e-9) return { text: "same", tone: "var(--text-secondary)" };
  const good = r.better ? (r.better === "up" ? d > 0 : d < 0) : null;
  return { text, tone: good == null ? "var(--text-secondary)" : good ? "var(--good-text)" : "var(--bad-text)" };
}

/** Numbers on the comparison cards: whole percents read better than "0.00%", and averages need one decimal at most. */
function show(v: number | null, f: CompareRow["fmt"]): string {
  if (v == null || !Number.isFinite(v)) return "–";
  if (f === "pct") return v === 0 ? "0%" : fmt(v, "pct");
  if (f === "num") return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return fmt(v, f);
}

export default async function ListPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const { isOwner } = await ownerState();
  if (!isOwner) return <Shell path="/lists" sp={searchParams}><Locked what="Lists" /></Shell>;
  const f = await getFilters(searchParams);
  const list = await openList(params.id, await viewerId());
  if (!list) notFound();
  const ids = list.items.map((i) => i.refId);
  const added = new Map(list.items.map((i) => [i.refId, i.addedAt]));
  const [table, cmp] = await Promise.all([listTable(list.kind, ids), listCompare(list.kind, ids, f.range)]);
  const k = KIND[list.kind];
  const gone = ids.length - table.rows.length;
  const keep = qs(f, {});

  return (
    <Shell path="/lists" sp={searchParams}>
      <Crumbs items={[["Lists", `/lists${keep}`], [k.label, null]]} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="page">{list.name}</h1>
          <span className="muted text-xs">{kindWord(list.kind, ids.length)} · {list.mine ? (list.shared ? "Shared with the team" : "Only you can see it") : `Shared by ${list.ownerName ?? "a teammate"}`}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {list.mine && (
            <form action={setListShared}>
              <input type="hidden" name="list" value={list.id} />
              <input type="hidden" name="shared" value={list.shared ? "0" : "1"} />
              <SubmitButton className="btn">{list.shared ? "Stop sharing" : "Share with the team"}</SubmitButton>
            </form>
          )}
          <a className="btn" href={`/api/lists/${list.id}/csv`} download>Download</a>
          {list.mine && (
            <details className="list-more relative">
              <summary className="btn">Rename or delete</summary>
              <div className="ui-pop list-more-pop p-3">
                <form action={renameList} className="flex gap-1.5">
                  <input type="hidden" name="list" value={list.id} />
                  <label className="sr-only" htmlFor="list-name">List name</label>
                  <input id="list-name" name="name" className="input min-w-0 flex-1" defaultValue={list.name} maxLength={80} />
                  <SubmitButton className="btn btn-sm">Rename</SubmitButton>
                </form>
                <form action={deleteList} className="mt-3 border-t border-[var(--border)] pt-3">
                  <input type="hidden" name="list" value={list.id} />
                  <p className="muted mb-2 text-xs">Deleting the list does not touch the {k.many} on it.</p>
                  <SubmitButton className="btn btn-sm text-[var(--bad-text)]">Delete this list</SubmitButton>
                </form>
              </div>
            </details>
          )}
        </div>
      </div>

      {ids.length > 0 && (
        <section className="card">
          <div className="panel-head">
            <h2 className="section">This list vs everyone else</h2>
            <span className="muted text-xs">Everyone = {cmp.everyone}{cmp.dated === false ? "" : ` (${f.range.from} to ${f.range.to})`}.</span>
          </div>
          <div className="kpis [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))] !rounded-none !border-0">
            {cmp.rows.map((r) => {
              const d = diff(r);
              return (
                <div key={r.label} className="kpi has-corner relative flex flex-col gap-0.5 bg-[var(--surface-1)] px-3.5 py-2.5">
                  <InfoTip corner text={r.info} label={r.label} />
                  <span className="corner-gap muted truncate text-xs">{r.label}</span>
                  <span className="text-[22px] font-semibold leading-tight tabular-nums">{show(r.list, r.fmt)}</span>
                  <span className="text-xs">
                    {d && <b className="tabular-nums" style={{ color: d.tone }}>{d.text} </b>}
                    {r.all != null ? <span className="muted">vs {show(r.all, r.fmt)} for everyone</span> : <span className="muted">of the whole store</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="card">
        <div className="panel-head">
          <h2 className="section">What&apos;s on it</h2>
          <span className="muted text-xs">{list.mine ? `Add more with the tick boxes on any ${k.one} table, or the Add to list button on a ${k.one}'s page.` : "Only the person who made this list can change it."}</span>
        </div>
        {table.rows.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead><tr><th>{table.head[0]}</th>{table.head.slice(1).map((h) => <th key={h}>{h}</th>)}<th>Added</th>{list.mine && <th><span className="sr-only">Remove</span></th>}</tr></thead>
              <tbody>
                {table.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="max-w-[18rem] truncate"><Link className="rec-link" href={`${r.href}${keep}`}>{r.title}</Link></td>
                    {r.cells.map((c, i) => <td key={i} className="max-w-[14rem] truncate">{c}</td>)}
                    <td className="muted whitespace-nowrap">{added.get(r.id) ? dayFmt.format(added.get(r.id)!) : ""}</td>
                    {list.mine && (
                      <td className="text-right">
                        <form action={removeFromList}>
                          <input type="hidden" name="list" value={list.id} />
                          <input type="hidden" name="ref" value={r.id} />
                          <button type="submit" className="ui-icon-btn !h-6 !w-6" aria-label={`Take ${r.title} off this list`} title="Take off this list">
                            <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                          </button>
                        </form>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted panel-body text-sm">Nothing on this list yet.</p>}
        {gone > 0 && <p className="muted panel-body text-xs">{gone.toLocaleString()} {gone === 1 ? `${k.one} on this list no longer exists` : `${k.many} on this list no longer exist`} (for example a deleted order), so {gone === 1 ? "it is" : "they are"} not shown.</p>}
      </section>
    </Shell>
  );
}
