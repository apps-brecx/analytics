import Link from "next/link";
import { Shell } from "@/components/Shell";
import { ReportsProvider } from "@/components/reports/ctx";
import { CardView } from "@/components/reports/CardView";
import { openCard, visibleReports } from "@/lib/reports/store";
import { reportsCtx } from "../../data";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function CardPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const isNew = params.id === "new";
  const [value, card, reports] = await Promise.all([reportsCtx(searchParams), isNew ? null : openCard(params.id), visibleReports()]);
  // Reports a card can go into: your own and ones shared with you to change (not templates).
  const into = reports.filter((r) => r.role !== "view" && !r.isTemplate).map((r) => ({ id: r.id, name: r.name }));
  const edit = isNew || searchParams.edit === "1";
  return (
    <Shell path="/reports" sp={searchParams}>
      {isNew || card ? <ReportsProvider value={value}><CardView key={card?.id ?? "new"} card={card} edit={edit} reports={into} /></ReportsProvider>
        : <section className="card mx-auto max-w-xl p-6"><h1 className="section">This card isn&apos;t available</h1><p className="muted mt-1 text-sm">It was deleted, or it belongs to someone else. Saved cards are private to the person who saved them.</p><Link className="btn mt-3" href="/reports?tab=cards">My cards</Link></section>}
    </Shell>
  );
}
