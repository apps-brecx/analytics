import { Shell } from "@/components/Shell";
import { ReportsProvider } from "@/components/reports/ctx";
import { ReportsList } from "@/components/reports/ReportsList";
import { prisma } from "@/lib/db";
import { myCards, visibleReports, who } from "@/lib/reports/store";
import { reportsCtx } from "./data";

type SP = Record<string, string | string[] | undefined>;

/** The Reports pages: All reports, and My cards (`cards`), the same screen opened on the saved cards. */
export async function ReportsHome({ searchParams, cards: onCards = false }: { searchParams: SP; cards?: boolean }) {
  const [value, reports, { viewer }] = await Promise.all([reportsCtx(searchParams), visibleReports(), who()]);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [deleted, cards, deletedCards] = viewer ? await Promise.all([
    prisma.report.findMany({ where: { ownerId: viewer, deletedAt: { not: null } }, select: { id: true, name: true }, orderBy: { deletedAt: "desc" }, take: 20 }),
    myCards(viewer),
    prisma.savedCard.findMany({ where: { ownerId: viewer, deletedAt: { gt: since } }, select: { id: true, name: true }, orderBy: { deletedAt: "desc" }, take: 20 }),
  ]) : [[], [], []];
  return (
    <Shell path={onCards ? "/reports/cards" : "/reports"} sp={searchParams}>
      <ReportsProvider value={value}><ReportsList onCards={onCards} reports={reports} deleted={deleted} cards={cards} deletedCards={deletedCards} /></ReportsProvider>
    </Shell>
  );
}
