"use client";
import { DataTable } from "@/components/ui/DataTable";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addPerson, removePerson, setSigninRequired, updatePerson } from "@/app/actions/users";
import { useBusy } from "@/components/shell/RouteBusy";

type Row = { id: string; name: string; email: string; lastSeen: string; /** Their level, for people who sign in with their Brecx account. */ brecx: string | null };
type Result = { ok: boolean; error?: string };

/** Settings > People: who can sign in, how codes are emailed, and whether sign-in is required. */
export function PeopleSettings({ people, meId, required, mailer, google, brecx }: {
  people: Row[]; meId: string | null; required: boolean; mailer: { ready: boolean; from: string | null }; google: "any" | "syruvia" | "none"; brecx: boolean;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [edit, setEdit] = useState<{ id: string; name: string; email: string } | null>(null);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  useBusy(pending);
  const router = useRouter();
  const run = (fn: () => Promise<Result>, after?: () => void) => start(async () => {
    setErr("");
    try {
      const r = await fn();
      if (!r.ok) { setErr(r.error ?? "That didn't work."); return; }
      after?.(); router.refresh();
    } catch (e) { setErr(e instanceof Error ? e.message : "That didn't work."); }
  });

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <DataTable>
          <thead><tr><th>Name</th><th>Email</th><th>Last used</th><th className="text-right"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {people.map((p) => edit?.id === p.id ? (
              <tr key={p.id}>
                <td><input className="input w-full" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} aria-label="Name" maxLength={40} autoFocus /></td>
                <td><input className="input w-full" type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} aria-label="Email" /></td>
                <td />
                <td className="whitespace-nowrap text-right"><span className="inline-flex gap-1.5">
                  <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => updatePerson(p.id, edit.name, edit.email), () => setEdit(null))}>Save</button>
                  <button type="button" className="btn btn-sm" onClick={() => setEdit(null)}>Cancel</button>
                </span></td>
              </tr>
            ) : (
              <tr key={p.id}>
                <td>{p.name}{p.id === meId && <span className="muted ml-1.5 text-xs">(you)</span>}</td>
                <td className="text-xs">{p.email}{p.brecx && <span className="muted"> · {p.brecx}, from Brecx</span>}</td>
                <td className="muted text-xs">{p.lastSeen}</td>
                <td className="whitespace-nowrap text-right"><span className="inline-flex gap-1.5">
                  <button type="button" className="btn btn-sm" disabled={pending} onClick={() => setEdit({ id: p.id, name: p.name, email: p.email })}>Edit</button>
                  <button type="button" className="btn btn-sm" disabled={pending} onClick={() => { if (confirm(p.brecx ? `Remove ${p.name}'s saved dates and home screen? To stop them signing in, take Analytics away on the Brecx Team page: until then they can sign in again.` : `Remove ${p.name}? They can't sign in any more, and their saved dates and home screen are deleted. Nothing else changes.`)) run(() => removePerson(p.id)); }}>Remove</button>
                </span></td>
              </tr>
            ))}
            {!people.length && <tr><td colSpan={4} className="muted text-sm">Nobody yet. Add yourself first, then the people you work with.</td></tr>}
          </tbody>
        </DataTable>
        <form className="mt-3 flex flex-wrap gap-1.5" onSubmit={(e) => { e.preventDefault(); run(() => addPerson(name, email), () => { setName(""); setEmail(""); }); }}>
          <input className="input w-40" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="New person's name" maxLength={40} />
          <input className="input w-64" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (any address, Gmail or not)" aria-label="New person's email" />
          <button type="submit" className="btn btn-primary" disabled={pending || !name.trim() || !email.includes("@")}>Add person</button>
        </form>
        {err && <p role="alert" className="mt-1.5 text-xs text-[var(--bad-text)]">{err}</p>}
      </div>

      <div className="grid gap-3 border-t border-[var(--border)] pt-3 text-sm sm:grid-cols-2">
        <div>
          <div className="font-medium">How people sign in</div>
          <ul className="muted mt-1 space-y-1 text-xs">
            {brecx && <li><b className="text-[var(--text-primary)]">Brecx account</b>: on. Who gets in, and at what level, is set on the <a href="https://app.brecx.com/team" className="ui-link">Brecx Team page</a>. Once someone has used it, the other ways stop working for them.</li>}
            <li><b className="text-[var(--text-primary)]">Continue with Google</b>: {google === "any" ? "on. Works with any Google account (Gmail or any company address)." : google === "syruvia" ? "on for syruvia.com Google accounts only, until the sign-in app for every Google account is saved." : "not set up yet."}</li>
            <li><b className="text-[var(--text-primary)]">Email me a code</b>: {mailer.ready ? <>on. Codes are sent from {mailer.from ?? "the connected mailbox"}. <a href="/api/auth/mailer" className="ui-link">Change mailbox</a></> : <>off until a mailbox is connected. <a href="/api/auth/mailer" className="ui-link">Connect a Gmail mailbox</a></>}</li>
          </ul>
        </div>
        <div>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={required} disabled={pending || (!required && !meId)}
              onChange={(e) => { const on = e.target.checked; if (!on || confirm("Only people on this list will be able to open the dashboard. You stay signed in on this browser. Turn it on?")) run(() => setSigninRequired(on)); }} />
            <span>
              <span className="font-medium">Require sign-in</span>
              <span className="muted block text-xs">
                {required ? "On: only the people above can open the dashboard." : meId ? "Off: anyone with the link can open the dashboard, as today." : "Off. Sign in on this browser first; the switch unlocks after that, so it can never lock you out."}
              </span>
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}
