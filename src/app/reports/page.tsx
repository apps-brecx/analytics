import { redirect } from "next/navigation";
import { ReportsHome } from "./ReportsHome";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function ReportsPage({ searchParams }: { searchParams: SP }) {
  // My cards has its own address in the menu; the old one still works.
  if (searchParams.tab === "cards") redirect(`/reports/cards?${new URLSearchParams(Object.entries(searchParams).flatMap(([k, v]) => (k === "tab" || v == null ? [] : [v].flat().map((x) => [k, x]))))}`);
  return <ReportsHome searchParams={searchParams} />;
}
