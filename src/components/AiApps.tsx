import { disconnectAiApp } from "@/app/actions/ai-apps";
import { ConnectAiButtons } from "@/components/ConnectAiButtons";
import { ago } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { DataTable } from "@/components/ui/DataTable";
import { UrlText } from "@/components/url/UrlText";
import { prisma } from "@/lib/db";
import { resourceOf } from "@/lib/mcp/access";
import { claudeCompanyLink } from "@/lib/mcp/links";

/** Connections: the address that lets Claude, ChatGPT and other AI apps read the dashboard's data, and which ones do. */
export async function AiApps({ base, canEdit }: { base: string; canEdit: boolean }) {
  const apps = await prisma.aiApp.findMany({ where: { connectedAt: { not: null } }, orderBy: { connectedAt: "desc" }, include: { person: { select: { name: true } } } });
  const address = resourceOf(base);
  return (
    <section id="ai-apps" className="card scroll-mt-20 space-y-3 p-4">
      <div>
        <h2 className="section">AI apps</h2>
        <p className="muted text-xs">Ask Claude, ChatGPT or another AI app about your data. They can only read, and never see customers&apos; emails or phone numbers.</p>
      </div>
      <ConnectAiButtons address={address} />
      <p className="muted text-xs">Confirm in the app, then press Allow here. If Claude says only an owner can add it, <a href={claudeCompanyLink(address)} target="_blank" rel="noreferrer" className="link">add it for the whole company</a>.</p>
      <p className="text-sm">Any other app: add this address as an MCP server. <UrlText url={address} full /></p>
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
