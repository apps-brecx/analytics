import Link from "next/link";
import { redirect } from "next/navigation";
import { origin } from "@/lib/connect/origin";
import { readAsk } from "@/lib/mcp/access";
import { findClient, redirectPlace } from "@/lib/mcp/clients";
import { currentUser } from "@/lib/users";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

/** An AI app sends people here to be let in. Drawn on its own, like the sign-in page. */
export default async function Authorize({ searchParams }: { searchParams: SP }) {
  const q = Object.fromEntries(Object.entries(searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const query = new URLSearchParams(Object.entries(q).filter((x): x is [string, string] => x[1] !== undefined)).toString();
  const me = await currentUser();
  if (!me && q.client_id) redirect(`/signin?next=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
  const client = q.client_id ? await findClient(q.client_id) : null;
  const r = readAsk(q, client, origin());
  if ("back" in r) redirect(r.back);

  return (
    <div className="signin-page">
      <div className="signin-card">
        <div className="mb-5 flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-192.png" alt="" width={32} height={32} />
          <span className="text-sm font-semibold">Syruvia Analytics</span>
        </div>
        {"stop" in r || !client || !me ? <Say title="Nothing to approve" text={"stop" in r ? r.stop : "Start again from the app."} />
          : me.role !== "editor" ? <Say title={`${client.name} can't be connected`} text="Only people with the Editor level can send data out of the dashboard. Ask a workspace admin to change yours on the Brecx admin page." />
          : (
            <form action="/oauth/answer" method="post" className="space-y-4">
              <div>
                <h1 className="text-base font-semibold">Let {client.name} read your data?</h1>
                <p className="muted mt-0.5 text-sm">Signed in as {me.email}</p>
              </div>
              <ul className="list-disc space-y-1 pl-4 text-sm">
                <li>It can look up sales, costs, ads, website visits, orders and customer names.</li>
                <li>It can&apos;t change anything, or see customers&apos; emails and phone numbers.</li>
                <li>You can disconnect it any time on the Connections page.</li>
              </ul>
              <p className="text-sm">You&apos;ll go back to <strong className="break-all">{redirectPlace(r.ask.redirectUri)}</strong>. Only allow this if you just started connecting {client.name} yourself.</p>
              <input type="hidden" name="query" value={query} />
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary flex-1">Allow</button>
                <button type="submit" name="no" value="1" className="btn flex-1">Cancel</button>
              </div>
            </form>
          )}
      </div>
    </div>
  );
}

function Say({ title, text }: { title: string; text: string }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-base font-semibold">{title}</h1>
        <p className="muted mt-0.5 text-sm">{text}</p>
      </div>
      <Link href="/connections" className="btn w-full">Open Connections</Link>
    </div>
  );
}
