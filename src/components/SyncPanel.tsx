import { DataTable } from "@/components/ui/DataTable";
import { ago } from "@/components/Shell";
import { prisma } from "@/lib/db";
import { JOBS } from "@/lib/jobs";
import { CADENCE } from "@/lib/live/cadence";

/**
 * How fresh each source is: the scheduled syncs with their last run, how live each source is, and the install steps.
 * Lives on Connections (it used to be repeated on Settings and Data quality).
 */
/** A job that saved its whole result as JSON shows "ok" plus its counts, not raw JSON. */
export function plainResult(msg: string | null | undefined): string {
  if (!msg) return "ok";
  if (!msg.trim().startsWith("{")) return msg;
  try {
    const o = JSON.parse(msg) as Record<string, unknown>;
    const bits = Object.entries(o).flatMap(([k, v]) => Array.isArray(v) ? [`${k} ${v.length}`] : typeof v === "number" ? [`${k} ${v}`] : []);
    return bits.length ? `ok · ${bits.join(" · ")}` : "ok";
  } catch { return msg; }
}

export async function SyncPanel() {
  const syncs = await prisma.syncStatus.findMany();
  const sync = new Map(syncs.map((s) => [s.source, s]));
  const origin = process.env.PIXEL_PUBLIC_ORIGIN || "https://t.syruvia.com";
  return (
    <>
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Scheduled syncs</h2>
          <DataTable>
            <thead><tr><th>Job</th><th>Runs</th><th>Last run</th><th>Result</th></tr></thead>
            <tbody>
              {Object.entries(JOBS).map(([name, j]) => {
                const s = sync.get(name) ?? sync.get(name.split("-")[0]);
                return (
                  <tr key={name}>
                    <td>{name}</td><td>{j.every}</td>
                    <td>{s?.ranAt ? ago(s.ranAt) : <span className="muted">never</span>}</td>
                    <td className="max-w-[28rem] truncate text-xs" title={s?.message ?? ""}>{s ? (s.ok ? (s.rows ? `${s.rows} rows` : plainResult(s.message)) : <span className="text-[var(--bad-text)]">{s.message}</span>) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </section>
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">How live each source is</h2>
          <DataTable>
            <tbody>
              {CADENCE.map((c) => <tr key={c.source}><td className="whitespace-nowrap align-top">{c.label}</td><td className="muted">{c.how}</td></tr>)}
            </tbody>
          </DataTable>
        </section>
      </div>
      <details className="card p-4 text-sm">
        <summary className="section cursor-pointer">Install steps (tracking on the store)</summary>
        <div className="mt-3 space-y-3">
          <p><b>1. Storefront:</b> add this line to <code>layout/theme.liquid</code> just before <code>&lt;/head&gt;</code>:</p>
          <pre className="overflow-x-auto rounded bg-[var(--grid)] p-2 text-xs">{`<script src="${origin}/p.js" async></script>`}</pre>
          <p><b>2. Checkout:</b> Shopify admin, Settings, Customer events, Add custom pixel &quot;Syruvia Analytics&quot;, paste the code from <a className="underline" href="/checkout-pixel.js" target="_blank" rel="noopener">checkout-pixel.js</a>, save and connect.</p>
          <p><b>3. DNS:</b> a CNAME record <code>t.syruvia.com</code> pointing to the collector service on Render.</p>
        </div>
      </details>
    </>
  );
}
