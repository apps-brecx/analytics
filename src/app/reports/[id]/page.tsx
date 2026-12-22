import Link from "next/link";
import { Shell } from "@/components/Shell";
import { ReportsProvider } from "@/components/reports/ctx";
import { ReportView } from "@/components/reports/ReportView";
import { openReport } from "@/lib/reports/store";
import { reportsCtx } from "../data";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function ReportPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const [value, report] = await Promise.all([reportsCtx(searchParams), openReport(params.id)]);
  const edit = typeof searchParams.edit === "string" ? searchParams.edit : null;
  return (
    <Shell path="/reports" sp={searchParams}>
      {report ? <ReportsProvider value={value}><ReportView key={report.id} report={report} edit={edit} /></ReportsProvider>
        : <section className="card mx-auto max-w-xl p-6"><h1 className="section">This report isn&apos;t available</h1><p className="muted mt-1 text-sm">It was deleted, or it hasn&apos;t been shared with you. Ask the person who made it to share it.</p><Link className="btn mt-3" href="/reports">All reports</Link></section>}
    </Shell>
  );
}
