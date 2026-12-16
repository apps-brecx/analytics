import { headers } from "next/headers";
import { addTeamAddress, removeTeamAddress } from "@/app/actions/site";
import { SubmitButton } from "@/components/SubmitButton";
import { ownerState } from "@/lib/connect/owner";
import { currentUser } from "@/lib/users";
import { REASON_LABEL, clientIp, internalConfig, internalCounts, ipKey, isReason, showIp } from "@/lib/internal-traffic";
import { ThisBrowserTeam } from "./ThisBrowserTeam";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/** The team's own visits: addresses and browsers whose store visits aren't recorded or counted. */
export async function TeamTraffic() {
  const [cfg, owner, me, counts] = await Promise.all([internalConfig(), ownerState(), currentUser(), internalCounts(new Date(Date.now() - 14 * 86_400_000))]);
  const ip = clientIp(headers());
  const onList = ip ? cfg.ips.some((x) => ipKey(x.ip) === ipKey(ip)) : false;
  const total = counts.reduce((a, c) => a + c.n, 0);
  return (
    <section className="card space-y-3 p-4 text-sm" id="team-visits">
      <div>
        <h2 className="font-medium">Your team&apos;s visits</h2>
        <div className="muted text-xs">Left out of recordings and of every visit number (Live now, Visitors, conversion rates). Orders still count.</div>
      </div>

      <ThisBrowserTeam signedIn={!!me} />

      <div className="border-t border-[var(--border)] pt-3">
        <div className="font-medium">Team internet addresses</div>
        <div className="muted mb-2 text-xs">Any phone or computer on these internet connections (office, home) is left out while it&apos;s on them.</div>
        {cfg.ips.length ? (
          <ul className="mb-2 space-y-1">
            {cfg.ips.map((x) => (
              <li key={x.ip} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{x.label}</span>
                <span className="muted tabular-nums">{showIp(x.ip)}</span>
                <span className="muted text-xs">added {day(x.at)}{x.by ? ` by ${x.by}` : ""}{ip && ipKey(ip) === ipKey(x.ip) ? " · you're on it now" : ""}</span>
                {owner.isOwner && (
                  <form action={removeTeamAddress} className="ml-auto">
                    <input type="hidden" name="ip" value={x.ip} />
                    <SubmitButton className="btn btn-sm">Remove</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : <div className="muted mb-2 text-xs">None yet.</div>}
        {owner.isOwner && ip && !onList && (
          <form action={addTeamAddress} className="flex flex-wrap items-center gap-2">
            <input name="label" className="input w-40" placeholder="Name, like Office" maxLength={60} aria-label="Name for this address" />
            <SubmitButton className="btn btn-primary">Add the address I&apos;m on now ({showIp(ip)})</SubmitButton>
          </form>
        )}
        {ip && onList && <div className="muted text-xs">The address you&apos;re on now is on the list.</div>}
      </div>

      <div className="border-t border-[var(--border)] pt-3 text-xs">
        <span className="font-medium">Team phones not signed in here:</span>{" "}
        <span className="muted">open <span className="tabular-nums">syruvia.com/?sa_internal=1</span> once on the phone and it stays a team phone (<span className="tabular-nums">?sa_internal=0</span> undoes it). Shopify&apos;s theme editor, theme previews and visits opened from Shopify admin are left out on their own.</span>
      </div>

      <div className="muted border-t border-[var(--border)] pt-3 text-xs">
        {total ? <>Left out in the last 14 days: <b className="text-[var(--text)]">{total.toLocaleString()} visit{total === 1 ? "" : "s"}</b> ({counts.map((c) => `${c.n} ${isReason(c.internal) ? REASON_LABEL[c.internal] : c.internal}`).join(", ")}).</> : "No team visits left out in the last 14 days yet."}
      </div>
    </section>
  );
}
