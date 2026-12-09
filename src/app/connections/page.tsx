import { Shell, ago } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { origin } from "@/lib/connect/origin";
import { ownerState } from "@/lib/connect/owner";
import { PROVIDERS, redirectUrl, type Provider } from "@/lib/connect/providers";
import { status, type Status } from "@/lib/connect/status";
import { chooseAccounts, disconnectProvider, joinOwner, runCheck, saveSetup } from "../actions/connections";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: SP[string]) => (Array.isArray(v) ? v[0] : v);

const PILL: Record<Status["state"], string> = {
  connected: "bg-[var(--good-text)]/10 text-[var(--good-text)]",
  ready: "bg-[var(--accent)]/10 text-[var(--accent)]",
  setup: "bg-[var(--grid)] muted",
  problem: "bg-[var(--bad-text)]/10 text-[var(--bad-text)]",
};

export default async function Connections({ searchParams }: { searchParams: SP }) {
  const base = origin();
  const [owner, statuses] = await Promise.all([ownerState(), Promise.all(PROVIDERS.map((p) => status(p.id)))]);
  const err = one(searchParams.err);
  const ok = one(searchParams.ok);
  const connected = statuses.filter((s) => s.state === "connected").length;

  return (
    <Shell path="/connections" sp={searchParams}>
      <div>
        <h1 className="page">Connections</h1>
        <p className="muted mt-1 text-sm">{connected} of {PROVIDERS.length} connected. Press Connect and sign in; the dashboard keeps the sign-in (encrypted) and the syncs use it.</p>
      </div>

      {err && <div role="alert" className="card border-[var(--bad-text)] p-3 text-sm text-[var(--bad-text)]">{err}</div>}
      {ok && <div className="card p-3 text-sm text-[var(--good-text)]">{PROVIDERS.find((p) => p.id === ok)?.name} is connected.</div>}

      {!owner.isOwner && (
        <form action={joinOwner} className="card flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-[16rem] flex-1">
            <h2 className="section">This browser can look but not change connections</h2>
            <p className="muted mt-1 text-xs">Connections were set up from another browser. Enter the owner code shown there to make changes here.</p>
          </div>
          <input name="code" className="input w-64" placeholder="Owner code" autoComplete="off" aria-label="Owner code" />
          <SubmitButton>Use code</SubmitButton>
        </form>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        {PROVIDERS.map((p, i) => <ProviderCard key={p.id} p={p} s={statuses[i]} base={base} canEdit={owner.isOwner} />)}
      </div>

      {owner.isOwner && owner.claimed && owner.code && (
        <details className="card p-4 text-sm">
          <summary className="cursor-pointer font-medium">Change connections from another device</summary>
          <p className="muted mt-2 text-xs">Only this browser can change connections. To allow another browser, open this page there and enter this owner code. Keep it private.</p>
          <code className="mt-2 inline-block rounded bg-[var(--grid)] px-2 py-1 text-xs">{owner.code}</code>
        </details>
      )}
    </Shell>
  );
}

function ProviderCard({ p, s, base, canEdit }: { p: Provider; s: Status; base: string; canEdit: boolean }) {
  const c = s.conn;
  const redirect = redirectUrl(base, p.id);
  const signedIn = p.oauth && Boolean(c.secrets.accessToken || c.secrets.refreshToken);
  const appReady = Boolean(c.secrets.clientId && c.secrets.clientSecret);
  const accounts = c.meta.accounts ?? [];
  const selected = new Set(c.meta.selected ?? []);
  const fill = (t: string) => t.replaceAll("{redirect}", redirect).replaceAll("{origin}", base);

  return (
    <section id={p.id} className="card scroll-mt-20 space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="section">{p.name}</h2>
          <p className="muted text-xs">{p.brings}</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PILL[s.state]}`}>{s.label}</span>
      </div>

      {(c.meta.who || c.meta.check) && (
        <p className="muted text-xs">
          {c.meta.who && <>Signed in as <span className="text-[var(--text-primary)]">{c.meta.who}</span>. </>}
          {c.meta.check && <>Last check {ago(new Date(c.meta.check.at))}: {c.meta.check.message}.</>}
          {c.meta.expiresAt && <> Sign-in lasts until {new Date(c.meta.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })}.</>}
        </p>
      )}

      {p.oauth && (
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && appReady && (
            <a href={`/api/connect/${p.id}/start`} className="btn btn-primary">{signedIn ? "Reconnect" : `Connect ${p.name.replace(" Ads", "")}`}</a>
          )}
          {canEdit && signedIn && (
            <form action={runCheck}><input type="hidden" name="provider" value={p.id} /><SubmitButton className="btn">Refresh accounts</SubmitButton></form>
          )}
          {canEdit && signedIn && (
            <form action={disconnectProvider}><input type="hidden" name="provider" value={p.id} /><SubmitButton className="btn">Disconnect</SubmitButton></form>
          )}
          {!appReady && <span className="muted text-xs">Do the one-time setup below first, then the Connect button shows up.</span>}
        </div>
      )}

      {accounts.length > 0 && (
        <form action={chooseAccounts} className="space-y-2">
          <input type="hidden" name="provider" value={p.id} />
          <div className="text-xs font-medium">Ad accounts to include</div>
          <div className="grid gap-1 text-sm sm:grid-cols-2">
            {accounts.map((a) => (
              <label key={a.id} className="flex items-center gap-2">
                <input type="checkbox" name="account" value={a.id} defaultChecked={selected.has(a.id)} disabled={!canEdit} />
                <span>{a.name} <span className="muted text-xs">{a.id}</span></span>
              </label>
            ))}
          </div>
          {canEdit && <SubmitButton className="btn">Save accounts</SubmitButton>}
        </form>
      )}

      {!p.oauth && s.state !== "connected" && canEdit && <SetupForm p={p} s={s} fill={fill} />}
      {(p.oauth || s.state === "connected") && (
        <details open={p.oauth && !appReady && s.state !== "connected"}>
          <summary className="muted cursor-pointer text-xs">{p.oauth ? (appReady ? "App setup (done)" : "One-time app setup") : "Change key"}</summary>
          <div className="mt-2">{canEdit ? <SetupForm p={p} s={s} fill={fill} /> : <Steps p={p} fill={fill} />}</div>
        </details>
      )}
    </section>
  );
}

function Steps({ p, fill }: { p: Provider; fill: (t: string) => string }) {
  return (
    <>
      <ol className="ml-4 list-decimal space-y-1 text-xs">
        {p.setup.map((t, i) => <li key={i}>{fill(t)}</li>)}
      </ol>
      {p.setupLink && <a href={p.setupLink.href} target="_blank" rel="noopener" className="mt-1 inline-block text-xs text-[var(--accent)] underline">{p.setupLink.label}</a>}
    </>
  );
}

function SetupForm({ p, s, fill }: { p: Provider; s: Status; fill: (t: string) => string }) {
  const c = s.conn;
  return (
    <form action={saveSetup} className="space-y-2">
      <input type="hidden" name="provider" value={p.id} />
      <Steps p={p} fill={fill} />
      {p.oauth && (
        <p className="text-xs">Redirect URL: <code className="select-all rounded bg-[var(--grid)] px-1.5 py-0.5">{fill("{redirect}")}</code></p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {p.fields.map((f) => {
          const saved = c.secrets[f.key];
          const shown = saved && !f.secret ? saved : "";
          const hint = saved ? (f.secret ? `Saved (ends ${saved.slice(-4)}); leave blank to keep` : "") : f.placeholder ?? "";
          return (
            <label key={f.key} className="block text-xs">
              <span className="muted">{f.label}</span>
              <input name={f.key} type={f.secret ? "password" : "text"} defaultValue={shown} placeholder={hint} autoComplete="off" spellCheck={false} className="input mt-0.5 w-full" />
            </label>
          );
        })}
      </div>
      <SubmitButton>Save</SubmitButton>
    </form>
  );
}
