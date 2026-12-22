import { Shell } from "@/components/Shell";
import { ReportsProvider } from "@/components/reports/ctx";
import { ReportsList } from "@/components/reports/ReportsList";
import { prisma } from "@/lib/db";
import { myCards, visibleReports, who } from "@/lib/reports/store";
import { reportsCtx } from "./data";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function ReportsPage({ searchParams }: { searchParams: SP }) {
  const [value, reports, { viewer }] = await Promise.all([reportsCtx(searchParams), visibleReports(), who()]);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [deleted, cards, deletedCards] = viewer ? await Promise.all([
    prisma.report.findMany({ where: { ownerId: viewer, deletedAt: { not: null } }, select: { id: true, name: true }, orderBy: { deletedAt: "desc" }, take: 20 }),
    myCards(viewer),
    prisma.savedCard.findMany({ where: { ownerId: viewer, deletedAt: { gt: since } }, select: { id: true, name: true }, orderBy: { deletedAt: "desc" }, take: 20 }),
  ]) : [[], [], []];
  return (
    <Shell path="/reports" sp={searchParams}>
      <ReportsProvider value={value}><ReportsList reports={reports} deleted={deleted} cards={cards} deletedCards={deletedCards} /></ReportsProvider>
    </Shell>
  );
}
