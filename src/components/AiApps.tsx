import { disconnectAiApp } from "@/app/actions/ai-apps";
import { ago } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { DataTable } from "@/components/ui/DataTable";
import { UrlText } from "@/components/url/UrlText";
import { prisma } from "@/lib/db";
import { resourceOf } from "@/lib/mcp/access";

/** Connections: the address that lets Claude, ChatGPT and other AI apps read the dashboard's data, and which ones do. */
export async function AiApps({ base, canEdit }: { base: string; canEdit: boolean }) {
  const apps = await prisma.aiApp.findMany({ where: { connectedAt: { not: null } }, orderBy: { connectedAt: "desc" }, include: { person: { select: { name: true } } } });
  return (
    <section id="ai-apps" className="card scroll-mt-20 space-y-3 p-4">
      <div>
        <h2 className="section">AI apps</h2>
        <p className="muted text-xs">Ask Claude, ChatGPT or another AI app about your data. They can only read, and never see customers&apos; emails or phone numbers.</p>
      </div>
      <p className="text-sm">Add this address in the app, then press Allow: <UrlText url={resourceOf(base)} full /></p>
      <ul className="muted space-y-1 text-xs">
        <li><strong>Claude:</strong> <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer" className="link">open Connectors</a>, then Add, Add custom connector.</li>
        <li><strong>ChatGPT:</strong> <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer" className="link">open Plugins</a>, then the plus button, Add custom MCP server. Choose OAuth.</li>
        <li><strong>Others:</strong> look for &ldquo;MCP server&rdquo; in the app&apos;s settings.</li>
      </ul>
      {apps.length > 0 && (
        <div className="overflow-x-auto">
          <DataTable>
            <thead><tr><th>App</th><th>Connected by</th><th>Last used</th><th className="text-right">Lookups</th><th className="text-right"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id}>
                  <td>{a.name}<span className="muted text-xs"> · {a.host}</span></td>
                  <td>{a.person.name}</td>
                  <td className="muted text-xs">{a.lastUsedAt ? ago(a.lastUsedAt) : "not yet"}</td>
                  <td className="text-right">{a.calls.toLocaleString("en-US")}</td>
                  <td className="text-right">{canEdit && <form action={disconnectAiApp}><input type="hidden" name="id" value={a.id} /><SubmitButton className="btn">Disconnect</SubmitButton></form>}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      )}
    </section>
  );
}
