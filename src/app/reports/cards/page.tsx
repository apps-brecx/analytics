import { ReportsHome } from "../ReportsHome";

export const dynamic = "force-dynamic";

export default function CardsPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  return <ReportsHome searchParams={searchParams} cards />;
}
